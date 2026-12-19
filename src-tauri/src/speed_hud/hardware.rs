//! Local-only telemetry. This command is independent from usage collection and
//! the websocket payload. No queries or GPU handles remain open while idle.
use std::{
    sync::{mpsc, Mutex},
    time::Duration,
};

#[derive(Default, Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hardware {
    ts: i64,
    cpu: Option<f64>,
    ram_used: Option<u64>,
    ram_total: Option<u64>,
    gpu: Option<f64>,
    gpu_name: Option<String>,
    vram_used: Option<u64>,
    vram_total: Option<u64>,
}

fn utilization(previous: Option<(u64, u64)>, current: (u64, u64)) -> Option<f64> {
    let (total, idle) = previous?;
    let elapsed = current.0.checked_sub(total)?;
    let busy = elapsed.checked_sub(current.1.checked_sub(idle)?)?;
    (elapsed > 0).then(|| 100. * busy as f64 / elapsed as f64)
}

// Keep rate counters on one thread across polls. A request after the idle
// timeout creates a fresh sampler and must wait one interval for CPU/GPU rates.
type Reply = mpsc::Sender<Hardware>;
fn read() -> Result<Hardware, String> {
    static WORKER: Mutex<Option<mpsc::SyncSender<Reply>>> = Mutex::new(None);
    let (reply, rx) = mpsc::channel();
    {
        let mut worker = WORKER.lock().map_err(|_| "hardware sampler unavailable")?;
        match worker.as_ref().map(|tx| tx.try_send(reply.clone())) {
            Some(Ok(())) => {}
            Some(Err(mpsc::TrySendError::Full(_))) => return Err("hardware sampler busy".into()),
            _ => {
                let (tx, requests) = mpsc::sync_channel::<Reply>(1);
                tx.send(reply).map_err(|e| e.to_string())?;
                std::thread::Builder::new()
                    .name("hud-hardware".into())
                    .spawn(move || {
                        let mut sampler = platform::Sampler::default();
                        while let Ok(reply) = requests.recv_timeout(Duration::from_secs(5)) {
                            let mut data = Hardware::default();
                            sampler.sample(&mut data);
                            data.ts = chrono::Utc::now().timestamp_millis();
                            let _ = reply.send(data);
                        }
                    })
                    .map_err(|e| e.to_string())?;
                *worker = Some(tx);
            }
        }
    }
    rx.recv_timeout(Duration::from_secs(4))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_monitor_hardware() -> Result<Hardware, String> {
    tauri::async_runtime::spawn_blocking(read)
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(windows)]
mod nvml;
#[cfg(windows)]
mod platform {
    use super::*;
    use windows::{
        core::{w, PCWSTR},
        Win32::{
            Foundation::FILETIME,
            Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE},
            System::{
                Performance::*,
                SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
                Threading::GetSystemTimes,
            },
        },
    };

    #[derive(Default)]
    pub struct Sampler {
        previous: Option<(u64, u64)>,
        gpu: Option<Gpu>,
        initialized: bool,
    }
    impl Sampler {
        pub fn sample(&mut self, data: &mut Hardware) {
            let mut mem = MEMORYSTATUSEX {
                dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
                ..Default::default()
            };
            let (mut idle, mut kernel, mut user) = (
                FILETIME::default(),
                FILETIME::default(),
                FILETIME::default(),
            );
            // The OS writes to owned, correctly sized structures only.
            unsafe {
                if GlobalMemoryStatusEx(&mut mem).is_ok() {
                    data.ram_total = Some(mem.ullTotalPhys);
                    data.ram_used = mem.ullTotalPhys.checked_sub(mem.ullAvailPhys);
                }
                if GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)).is_ok() {
                    let ticks =
                        |v: FILETIME| ((v.dwHighDateTime as u64) << 32) | v.dwLowDateTime as u64;
                    let current = (ticks(kernel) + ticks(user), ticks(idle));
                    data.cpu = utilization(self.previous.replace(current), current);
                }
            }
            if !self.initialized {
                self.gpu = Gpu::open();
                self.initialized = true;
            }
            if let Some(gpu) = &mut self.gpu {
                gpu.sample(data);
            }
        }
    }
    struct Gpu {
        nvml: Option<nvml::Device>,
        name: String,
        luid: String,
        total: u64,
        query: PDH_HQUERY,
        engine: PDH_HCOUNTER,
        memory: PDH_HCOUNTER,
    }
    impl Drop for Gpu {
        fn drop(&mut self) {
            if !self.query.is_invalid() {
                unsafe {
                    PdhCloseQuery(self.query);
                }
            }
        }
    }
    impl Gpu {
        fn open() -> Option<Self> {
            // Pick one physical adapter by dedicated capacity. Match both
            // counters by its LUID so CPU-integrated and discrete values never mix.
            unsafe {
                let factory: IDXGIFactory1 = CreateDXGIFactory1().ok()?;
                let desc = (0..64)
                    .map_while(|i| factory.EnumAdapters1(i).ok())
                    .filter_map(|a| a.GetDesc1().ok())
                    .filter(|d| d.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 == 0)
                    .max_by_key(|d| d.DedicatedVideoMemory)?;
                let end = desc
                    .Description
                    .iter()
                    .position(|v| *v == 0)
                    .unwrap_or(desc.Description.len());
                let mut gpu = Self {
                    nvml: if desc.VendorId == 0x10de {
                        nvml::Device::open(
                            desc.AdapterLuid,
                            &String::from_utf16_lossy(&desc.Description[..end]),
                        )
                    } else {
                        None
                    },
                    name: String::from_utf16_lossy(&desc.Description[..end]),
                    luid: format!(
                        "luid_0x{:08x}_0x{:08x}_",
                        desc.AdapterLuid.HighPart as u32, desc.AdapterLuid.LowPart
                    ),
                    total: desc.DedicatedVideoMemory as u64,
                    query: Default::default(),
                    engine: Default::default(),
                    memory: Default::default(),
                };
                if PdhOpenQueryW(PCWSTR::null(), 0, &mut gpu.query) == 0 {
                    PdhAddEnglishCounterW(
                        gpu.query,
                        w!("\\GPU Engine(*)\\Utilization Percentage"),
                        0,
                        &mut gpu.engine,
                    );
                    PdhAddEnglishCounterW(
                        gpu.query,
                        w!("\\GPU Adapter Memory(*)\\Dedicated Usage"),
                        0,
                        &mut gpu.memory,
                    );
                }
                Some(gpu)
            }
        }
        fn sample(&mut self, data: &mut Hardware) {
            data.gpu_name = Some(self.name.clone());
            data.vram_total = (self.total > 0).then_some(self.total);
            if let Some(device) = &self.nvml {
                device.sample(data);
                if data.gpu.is_some() && data.vram_used.is_some() {
                    return;
                }
            }
            if self.query.is_invalid() || unsafe { PdhCollectQueryData(self.query) } != 0 {
                return;
            }
            let mut engines = std::collections::HashMap::new();
            counter(self.engine, |name, v| {
                if let Some((_, suffix)) = name.split_once(&self.luid) {
                    // Aggregate processes sharing a physical engine, then
                    // report the busiest engine rather than adding engines.
                    if let Some((key, _)) = suffix.split_once("_engtype_") {
                        *engines.entry(key.to_owned()).or_insert(0.) += v;
                    }
                }
            });
            data.gpu = data
                .gpu
                .or_else(|| engines.into_values().reduce(f64::max).map(|n| n.min(100.)));
            counter(self.memory, |name, v| {
                if data.vram_used.is_none() && name.contains(&self.luid) {
                    data.vram_used = Some(v as u64);
                }
            });
        }
    }

    fn counter(handle: PDH_HCOUNTER, mut accept: impl FnMut(&str, f64)) {
        if handle.is_invalid() {
            return;
        }
        // PDH returns an array followed by inline UTF-16 instance names.
        // Allocate aligned storage, and consume all names before freeing it.
        unsafe {
            let (mut bytes, mut count) = (0, 0);
            if PdhGetFormattedCounterArrayW(handle, PDH_FMT_DOUBLE, &mut bytes, &mut count, None)
                != PDH_MORE_DATA
                || bytes == 0
                || bytes > 16 * 1024 * 1024
            {
                return;
            }
            let size = std::mem::size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>();
            let mut buf =
                vec![PDH_FMT_COUNTERVALUE_ITEM_W::default(); (bytes as usize).div_ceil(size)];
            if PdhGetFormattedCounterArrayW(
                handle,
                PDH_FMT_DOUBLE,
                &mut bytes,
                &mut count,
                Some(buf.as_mut_ptr()),
            ) != 0
            {
                return;
            }
            for item in buf.iter().take(count as usize) {
                if item.FmtValue.CStatus > 1 || item.szName.is_null() {
                    continue;
                }
                let v = item.FmtValue.Anonymous.doubleValue;
                if v.is_finite() && v >= 0. {
                    if let Ok(name) = item.szName.to_string() {
                        accept(&name.to_ascii_lowercase(), v);
                    }
                }
            }
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;
    #[derive(Default)]
    pub struct Sampler {
        #[cfg(target_os = "linux")]
        previous: Option<(u64, u64)>,
    }
    impl Sampler {
        pub fn sample(&mut self, _data: &mut Hardware) {
            #[cfg(target_os = "linux")]
            {
                if let Ok(text) = std::fs::read_to_string("/proc/stat") {
                    let values: Vec<u64> = text
                        .lines()
                        .next()
                        .unwrap_or("")
                        .split_whitespace()
                        .skip(1)
                        .take(8)
                        .filter_map(|s| s.parse().ok())
                        .collect();
                    if values.len() == 8 {
                        let current = (values.iter().sum(), values[3] + values[4]);
                        _data.cpu = utilization(self.previous.replace(current), current);
                    }
                }
                if let Ok(text) = std::fs::read_to_string("/proc/meminfo") {
                    let bytes = |key: &str| {
                        text.lines()
                            .find_map(|l| l.strip_prefix(key))?
                            .split_whitespace()
                            .next()?
                            .parse::<u64>()
                            .ok()?
                            .checked_mul(1024)
                    };
                    _data.ram_total = bytes("MemTotal:");
                    _data.ram_used = _data
                        .ram_total
                        .zip(bytes("MemAvailable:"))
                        .and_then(|(total, free)| total.checked_sub(free));
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cpu_deltas() {
        assert_eq!(utilization(None, (20, 3)), None);
        assert_eq!(utilization(Some((20, 3)), (20, 3)), None);
        assert_eq!(utilization(Some((20, 3)), (10, 0)), None);
        assert_eq!(utilization(Some((20, 3)), (120, 23)), Some(80.));
    }
    #[cfg(windows)]
    #[test]
    fn windows_local_readings() {
        let _ = read().unwrap();
        std::thread::sleep(Duration::from_millis(1050));
        let frame = read().unwrap();
        println!("{frame:?}");
        assert!((0.0..=100.).contains(&frame.cpu.unwrap()));
        assert!(frame.ram_total.unwrap() >= frame.ram_used.unwrap());
        if let Some(v) = frame.gpu {
            assert!((0.0..=100.).contains(&v));
        }
    }
}
