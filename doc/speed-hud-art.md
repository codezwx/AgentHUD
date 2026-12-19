# 速度悬浮窗场景原画

三张静态背景使用内置 image_gen 生成，项目使用 WebP 编码。模型、角色、车道、动作、数字与图表均由前端渲染。

## 竞速 · src/speed/circuit.webp

Ultra-wide panoramic cinematic key art, 3:1 banner, for an original futuristic motorsports speed meter. A single extremely sleek low angular black graphite endurance prototype racing car with luminous electric turquoise light blades, white aerodynamic panels, a dramatic big rear wing and coral orange trim, in a rear three-quarter chase shot, hurtling toward the right, low camera. Reflective black wet asphalt, long perspective streaks of turquoise and red taillight trails. Futuristic neon highway at midnight, dark petrol blue palette. High-end realistic automotive advertising photography with dynamic motion and crisp sharp car. IMPORTANT composition: the entire car is a small subject located at 71% across, centered vertically, occupies 41 percent of canvas WIDTH and less than 46 percent height, ample dark sky and road. Left 42 percent of image is very dark negative space, mostly streaks in deep blue. No lettering or numbers, no logos, no typography, no people, no UI, edge-to-edge image.

## 办公室 · src/speed/atelier.webp

Create one polished anime visual novel environment painting, landscape 5:4, full bleed, a sophisticated atelier for software engineers high above a futuristic Japanese city on a luminous rainy blue hour night. Game background plate viewed STRAIGHT ON as a stage with gentle one point perspective looking down across the floor. Top 40 percent is the entire back wall. A dark teal elegant sliding elevator with two brass seams and a tiny illuminated indicator on far LEFT (center 9% across), center is a huge uninterrupted vaulted picture window showing watercolor cool periwinkle clouds, a luminous turquoise distant harbor and indigo skyline with little warm bokeh dots, a delicate silver crescent, a few delicate hanging leafy plants and amber pendant lamps. On far RIGHT (last 26 percent of width) a built-in very detailed cozy walnut espresso bar, glowing amber shelves, stacked porcelain cups, a prominent silver barista espresso machine, grinder and softly illuminated steaming cup, delicate coffee cup shaped brass neon pictogram above bar. Lit by warm copper track lights. Slightly art deco warm walnut trim, smoked glass, brass, sumptuous luminous Japanese anime film background, crisp exquisite painted detail, rich cyan shadows contrasted with pools of honey light. Restrained atmospheric highlights, very readable shapes. LOWER 60 percent of frame is only the completely empty smooth, matte midnight blue slate floor with very soft broken reflections of the window, long light streaks. All furnishings are against the back wall, not in foreground. No desks, no chairs, no humans, NO lettering, no watermark, no UI. No border.

角色动作来自 AI-Character-Packs 的独立角色包，生成记录见该仓库的 OFFICE.md。

## 全员 · src/speed/aurora.webp

Original premium anime fantasy background illustration for a character party selection scene, near square landscape 5:4, full bleed. A vast midnight-blue starry night, a delicate sweeping turquoise aurora curling from top left into a violet nebula on the far right and two pale shooting stars, thin luminous constellations, glowing blue horizon above a sea of ethereal clouds, dark flying rock silhouettes with small pointed crystalline ruins at the extreme edges only. A thin circular floating obsidian stage on bottom quarter, seen nearly edge on, delicate cyan luminous runes along the rim. Top and bottom margins are dark. The center 80 percent width must be deep dark blue, subtle, atmospheric and very open so three figures can be placed over it in code. Rich painterly stylized art, jewel colors, breathtaking subtle lighting, high-end atmospheric fantasy world. No people, no characters, no letters, no text, no UI, no logos, no borders.

## 办公室内置动作资源

来自 AI-Character-Packs 已签名目录第 3 版的 17 个 ZIP。逐包验签目录并核对大小和 SHA-256 后，使用 office 和 office-front 两张透明 PNG 生成 public/office-motion/ 下的 WebP。宽高均取原图的 62.5%，高质量缩放，编码质量 0.86。以文件名中的角色 ID 和版本匹配 src/speed/officeSheets.json。帧矩形的左、上、右、下边界均按相同比例向下取整，锚点按比例四舍五入。镜像索引沿用原包。署名和许可见 public/office-motion/CREDITS.txt。

## 轻量模式的工位近景

近景基于上面相同版本的已验签角色包。用 RigPlayer 以原生 1280 × 1280 绘制 wait 和 focus 姿势，office=true，reducedMotion=true，intensity=0.25，活动分别设为 pause 与 work，保留原始透明度。根据 landmarks.face 在 1.14 倍留白画布上的投影位置取 960 × 620 的窗口，面部锚点取 (480, 205)。使用浏览器原生 WebP 编码器，质量 0.96。图集用于人物全身动作，近景用于拉近后的工位特写。具体署名和授权见 public/office-motion/CREDITS.txt。

## 动态工位和打字动作

public/office-rig 使用上述 17 个经校验的同版本角色包内 poses/wait 的 rig.json 和原尺寸图集。前者用 gzip 压缩，后者保留透明通道并转为质量 0.95 的 WebP。逐包出处和许可见 public/office-motion/CREDITS.txt。

public/office-motion/<id>-seated.webp 是 17 套独立的透明坐姿图集。每张图均以本角色的 desk-wait 原画近景为输入，用 image_gen 单独绘制，再以 WebP 质量 0.94 编码，保留透明度和 1254 × 1254 原始尺寸。每格 627 × 627，按从左到右、从上到下的顺序绘制双手静置、左手抬起、右手抬起、闭眼。每格都包含头部、上身、双臂、双手和键盘。

src/speed/rig/typingPose.ts 记录每位角色的键盘、指尖、双眼和闭眼画格偏移。工作和待机始终使用双手放在键盘上的完整坐姿，保留原图集中的高抬手画格但不播放。闭眼时只读取第四格的眼部。头颈、两侧发丝、瞳孔、手腕、左右食指及中指共用骨骼网格。每组击键后有短暂停顿，输出速度影响落键间隔。开始工作约 0.67 秒，停下约 0.8 秒，中途切换方向保留当前进度。自定义目录角色不替换。

以下是制作图集使用的主提示词。Claude、DeepSeek、GPT 的手部动作按此版本生成，其余角色将第二、三帧的抬手幅度限定为一个键帽高度。每次生成只传入一张对应角色原画，并在末尾追加该角色的细节说明。

```text
Create one professional 2x2 animation sprite sheet on TRANSPARENT background, square canvas. FOUR full, separate, fully painted MATCHING animation cels of the exact same adult anime woman from the provided reference, seated upright typing at a small keyboard, facing us. Preserve her exact beautiful detailed anime illustration style, proportions, hair, face, costume, accessories and identity. Full upper-body portrait from top of hair/hat to waist. Each pose is a seamless complete drawing with both connected shoulders, natural elbows bent at her sides, both forearms foreshortened reaching toward us, loose wrists, two delicate hands with slender separated fingers typing on a slim low-profile dark slate compact mechanical keyboard with pale lavender keycaps at the very bottom. No held object or props, no table or chair, no monitor or laptop. Nothing visible below keyboard. Keep long hair behind her arms. 
Strict evenly spaced grid of 2 columns and 2 rows, no lines or text. Center each whole figure in its quadrant with ample transparent gutter on every side. Front facing fixed camera, same head and face at EXACTLY same position, same size and keyboard baseline in each cell. These cels are for animation, use identical linework, geometry, facial expression and colors except for requested subtle movements. 
1 top left: open eyes, calm, both hands gently resting on home row.
2 top right: same but viewer LEFT wrist and fingers lift visibly above keys, right fingers pressing keys.
3 bottom left: same but viewer RIGHT wrist and fingers lifting above keys while left presses keys.
4 bottom right: same as frame 1 with both eyes CLOSED in a soft natural blink. 
Gentle attractive smile, elegant clear fine line art and detailed soft cel shading like the original. NO extra people, no cropped headwear, no logos added, no text, no labels. Background must be fully transparent.
```

- `claude`  Preserve orange flower hair ornament and brooch, amber eyes, ivory blouse, lace-up sleeves and black ribbons. Remove the book entirely.
- `deepseek`  Keep her whale fin ears, deep ocean-blue long hair and white maid headband, dark blue sleeves with white cuff frills. Remove bowl, rice and chopsticks entirely.
- `gemini`  Preserve cat ears, purple-blue hair, star ribbon, viewer left red eye and right gold eye. No star held in her hands.
- `glm`  Preserve black cat ears, sleepy mask pushed up on her hair, Z badges, bells, soft white sleeves. Remove book.
- `gpt`  Keep her white dragon horns and small lavender wings, pale purple eyes, white braided knot hair clip. Remove the floating blue cloud entirely.
- `grok`  Keep little black and gold crown, bat wing ribbons, blue eyes, blonde twin tails, black and gold outfit. Remove giant staff entirely including behind her crown.
- `hunyuan`  Preserve red scarf, long ink-blue hair, gold hairpin tassel, warm dark sleeves with white fur trim.
- `jev`  Preserve feathered cape and headpiece, black crossed ornamental face accessory, black and magenta hair.
- `kimi`  Preserve little nose bandage, silver hair, prism hair clip, K bow, moon and star cape. Remove flute.
- `llama`  Keep fluffy ears, long cream hair and ivory hoodie with blue infinity motifs.
- `minimax`  Keep pink uniform, pale beret with red audio waveform emblem, orange hair and coral eyes. No croissant or film props.
- `mistral`  Preserve hat with feather, M badge, amber hair and ears, ivory and red gold brocade sleeves, white gloves. No cane or props.
- `perplexity`  Keep teal hair, delicate eyeglasses, headphones, P hairclip, teal long sleeves and gold trim. No staff or baggage.
- `qwen`  Keep periwinkle side braid, ornate side fascinator, blue Chinese embroidered sleeves and white gloves. Remove fan.
- `rwkv`  Preserve dark indigo feathered outfit, violet corona above head, folded wings behind her, long black-purple gloves. Remove signs and bird completely.
- `seed`  Preserve the violet-cyan ponytail, white and blue tech uniform, ID badge and loose sleeves. Remove doll and devices entirely.
- `wenxin`  Keep rich blue hair with the thin red streak and hexagon clip, blue capelet, bow and frilled white sleeves. Seated in her wheelchair, just a sliver of blue backrest visible. No books, no equipment.
