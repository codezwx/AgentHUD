//! Optional NVIDIA driver counters. No CLI, background processes or bundled DLLs.
use super::Hardware;
use std::ffi::c_void;
use windows::{
    core::{s, w},
    Win32::{
        Foundation::{FreeLibrary, HMODULE, LUID},
        System::LibraryLoader::{GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32},
    },
};

type Handle = *mut c_void;
type Shutdown = unsafe extern "C" fn() -> i32;
type ReadUsage = unsafe extern "C" fn(Handle, *mut Usage) -> i32;
type ReadMemory = unsafe extern "C" fn(Handle, *mut Memory) -> i32;
#[repr(C)]
#[derive(Default)]
struct Usage {
    gpu: u32,
    memory: u32,
}
#[repr(C)]
#[derive(Default)]
struct Memory {
    total: u64,
    free: u64,
    used: u64,
}
struct Driver {
    module: HMODULE,
    shutdown: Option<Shutdown>,
}
impl Drop for Driver {
    fn drop(&mut self) {
        unsafe {
            if let Some(close) = self.shutdown {
                close();
            }
            let _ = FreeLibrary(self.module);
        }
    }
}

pub(super) struct Device {
    _driver: Driver,
    handle: Handle,
    usage: ReadUsage,
    memory: ReadMemory,
}

impl Device {
    pub(super) fn open(id: LUID, description: &str) -> Option<Self> {
        // The signatures below are NVML's C ABI (v1 memory structure). Keep
        // the library loaded until every pointer and handle has been retired.
        unsafe {
            let mut driver = Driver {
                module: LoadLibraryExW(w!("nvml.dll"), None, LOAD_LIBRARY_SEARCH_SYSTEM32).ok()?,
                shutdown: None,
            };
            macro_rules! function {
                ($name:literal,$ty:ty) => {
                    std::mem::transmute::<unsafe extern "system" fn() -> isize, $ty>(
                        GetProcAddress(driver.module, s!($name))?,
                    )
                };
            }
            let init = function!("nvmlInit_v2", unsafe extern "C" fn() -> i32);
            let close = function!("nvmlShutdown", Shutdown);
            if init() != 0 {
                return None;
            }
            driver.shutdown = Some(close);
            let count = function!(
                "nvmlDeviceGetCount_v2",
                unsafe extern "C" fn(*mut u32) -> i32
            );
            let get = function!(
                "nvmlDeviceGetHandleByIndex_v2",
                unsafe extern "C" fn(u32, *mut Handle) -> i32
            );
            let name = function!(
                "nvmlDeviceGetName",
                unsafe extern "C" fn(Handle, *mut u8, u32) -> i32
            );
            type GetLuid = unsafe extern "C" fn(Handle, *mut u8, *mut u32) -> i32;
            let luid = GetProcAddress(driver.module, s!("nvmlDeviceGetLuid"))
                .map(|p| std::mem::transmute::<unsafe extern "system" fn() -> isize, GetLuid>(p));
            let mut n = 0;
            if count(&mut n) != 0 {
                return None;
            }
            let expected = [id.LowPart.to_le_bytes(), id.HighPart.to_le_bytes()].concat();
            for i in 0..n.min(64) {
                let mut handle = std::ptr::null_mut();
                if get(i, &mut handle) != 0 || handle.is_null() {
                    continue;
                }
                let mut bytes = [0u8; 8];
                let mut mask = 0;
                if luid.is_some_and(|f| f(handle, bytes.as_mut_ptr(), &mut mask) == 0) {
                    if bytes[..] != expected[..] {
                        continue;
                    }
                } else {
                    let mut buffer = [0u8; 128];
                    if n != 1 || name(handle, buffer.as_mut_ptr(), 128) != 0 {
                        continue;
                    }
                    let end = buffer.iter().position(|b| *b == 0).unwrap_or(128);
                    if !String::from_utf8_lossy(&buffer[..end]).eq_ignore_ascii_case(description) {
                        continue;
                    }
                }
                return Some(Self {
                    handle,
                    usage: function!("nvmlDeviceGetUtilizationRates", ReadUsage),
                    memory: function!("nvmlDeviceGetMemoryInfo", ReadMemory),
                    _driver: driver,
                });
            }
        }
        None
    }
    pub(super) fn sample(&self, data: &mut Hardware) {
        let mut usage = Usage::default();
        let mut memory = Memory::default();
        unsafe {
            if (self.usage)(self.handle, &mut usage) == 0 && usage.gpu <= 100 {
                data.gpu = Some(usage.gpu as f64);
            }
            if (self.memory)(self.handle, &mut memory) == 0
                && memory.total > 0
                && memory.used <= memory.total
            {
                data.vram_used = Some(memory.used);
                data.vram_total = Some(memory.total);
            }
        }
    }
}
