# 竞速车库与办公室布置素材

内置 image_gen 生成三张原始图集。透明赛车以两列九行排列，前 17 个位置按角色包 ID 固定，第 18 辆供设备和未知模型使用。车轮中心与轮毂半径见 RaceCar.tsx，角色与赛车映射见 teams.ts。素材以 WebP 本地打包。

public/race/ 下的角色立绘来自本地已验签的 AI-Character-Packs 第三版目录中的 preview.png，仅转换成 WebP，运行时在头像框中取景。角色署名与许可详见 [CREDITS.txt](../public/race/CREDITS.txt)。

## public/race/grid.webp

以首版赛车图集和 public/race/gpt.webp 原画为参考，最终修订提示词如下。

Edit the first image (transparent racing car sprite sheet). Preserve the sheet organization rigidly: exactly TWO columns x NINE rows, 18 cars, no shadows, transparent background. Every car faces RIGHT, pure side profile. Keep the polished, brilliant metallic detailing and circular wheels. No letters or text. Second image is a PALETTE and SYMBOL reference for the third-row-left car ONLY, do not draw any humans. No green anywhere. Make each car an original detailed race livery with recognizable theme, keep the cars separated with generous transparent gutters. 
Row 1: keep the orange book coupe on left and the blue whale racer on right exactly.
Row 2: left twin-tailed iridescent lilac/pink with four-pointed star patterns. Right change the blue sedan to a strictly BLACK and WHITE split spy racer, intricate black and white diamond chessboard. 
Row 3: LEFT IS MOST IMPORTANT. Change the jade car to a completely pearlescent white DRAGON supercar with white scale detailing and soft glacial violet shading, glowing lavender wheel rims, pearl white curving dragon horns, a pair of WHITE and LAVENDER batwing shaped fins and a large beautiful detailed WHITE western dragon graphic over a lavender door panel. Inspired by the second image's white hair, pale lilac scaled tail and silver white horns. No trace of mint green or turquoise. Right open wheel car BLACK with antique GOLD crossed axe graphics and dark wine trim.
Row 4: left white winter touring car with sweeping RED scarf stripe across midnight navy blue skirt. Right black with shocking magenta accents and elegant silver scales of justice emblem, feathered fins instead of shark motif.
Row 5: left KEEP midnight blue and silver moon racecar. Right cream white rally car with sky blue infinity graphic.
Row 6: left pearl cream and coral orange coupe with filmstrip graphics; right medieval red and ivory racing wedge with gold pinstripes and a gold sword graphic.
Row 7: left dark teal and bronze compass rose roadster. Right powder blue white and indigo triangular race car, delicate gold lines and folded fan design.
Row 8: left classical long-hood race coupe BLACK with intense glowing violet raven wings on its doors, violet neon wheels, no green. Right purple, white and bright cyan electric hatchback with glowy cyan star.
Row 9: left white and cobalt blue GT inspired by ECG heartbeat line and book graphics, right same neutral silver carbon supercar.
All 9 rows, do not omit any car. Strict transparent alpha. NO people or illustrations of people.

## src/speed/windows.webp

Background atlas, wide landscape canvas, four distinct horizontal ultra-wide panoramic Japanese anime landscape paintings stacked vertically, EXACTLY FOUR equal-height full-width horizontal strips edge to edge, zero margins no frames no borders. Each strip paints a distant outdoor view through office windows, in painterly rich detail, warm lighting and luminous cinematic depth like high-budget animation backgrounds. NO glass, buildings in foreground, no interior furniture, no people, NO TEXT. Top quarter: brilliant sunny blue sky, cotton cumulus clouds over a coastal metropolis, turquoise bay down below. Second quarter: layered majestic snowy alpine mountains reflected on a sapphire lake, dark spruce on edges, distant lights, blue hour, magical. Third quarter: vivid orange sun setting behind the Tokyo high rise city skyline with blazing pink clouds, electric windows reflecting on river, violet shadows. Bottom quarter: moonlit Japanese garden viewed across a tranquil pond framed by pink cherry blossoms and glowing warm light lanterns with a pagoda in the distance. 4 even distinct wide panels.

## src/speed/furnishings.webp

以首版室内摆件和 public/race/gpt.webp 原画为参考，最终修订提示词如下。

Edit the FIRST transparent atlas of cozy anime game furniture. Preserve EXACT layout, same plush sofas in rows 1-2, 18 trinkets in 3 rows of SIX with equal spacing, and the SIX animation frames of the ginger walking and sleeping cat in row 6. Retain all transparent areas, no borders no ground. Each object completely isolated. The second reference is ONLY a design reference to inform the little white dragon figure; do NOT draw a person. 
IMPORTANT: replace the mint green Chinese dragon in the trinket row under the sofas with a cute chubby WHITE BABY DRAGON. Pearly snow-white scales, elegant two white gently curved ribbed horns, lavender ears, pale lilac bat wings, lavender eyes, a little white and lavender dragon tail, soft pastel lilac shadows, a tiny floating powder-blue cloud with two dark blue oval eyes beside it. NO GREEN whatsoever on this dragon, no gold, no green. 
Repaint desk ornaments to exactly this arrangement, left to right, 6 small detailed resin figurines per row:
3. Red stack of books with orange flower, blue whale, twin iridescent purple and pink stars, black and white kitty sleep mask with two pointy cat ears, THE PEARLY WHITE AND PALE LAVENDER SMALL DRAGON, golden-black double axe with a wine red gem.
4. Cute black and white penguin in a red scarf, silver balance scale with magenta details, silver crescent moon with stars, cute ivory fluffy llama with sky blue bow, coral retro camera with movie clapperboard, long golden baguette with sword hilt.
5. Antique brass compass, open blue and cream folding fan, dark purple raven, cyan glimmer star with blue circular headphones, pile of blue vintage books tied with a bow, cute white robot with blue glowing eyes.
Same 4 ornate sofas, same six ginger kitten frames. Keep all sprites apart with wide gaps of transparent pixels.

## src/speed/harbor.webp

竞速顶部使用内置 image_gen 生成的无车海港夜景，转换为 WebP。角色和赛车沿用上方的独立素材。

Use case: stylized-concept. Production background art for a sleek miniature racing broadcast HUD. A single ultra-wide 3:1 panoramic anime illustration of an EMPTY elevated nighttime raceway on a futuristic waterfront, strictly SIDE ON like a 2D side scrolling racing game. The racetrack is completely horizontal across the entire image with NO perspective convergence and NO vanishing point. The lowest 23 percent is wet dark asphalt catching razor thin reflections of cyan and warm orange lamps, a single subtle low metallic safety rail running across the full width at the 76 percent horizon, with luminous blue-cyan right-pointing racing chevrons beside the rail. Above, a gorgeous layered cobalt and midnight violet urban skyline with luminous skyscraper windows, a huge sleek illuminated suspension bridge arch at the far right, shimmering bay, scattered amber lights, a few pink high clouds. Ink indigo at the left, deep electric blue at the right. Concentrate the most spectacular city and bridge lights in the RIGHT half. An intentional sense of speed via lateral streaked lights in foreground, city in focus. Refined high-budget anime film background painting with atmospheric depth, crisp detail, brilliant highlights, restrained neon color. Edge to edge scene. No text, no numbers, no branding, no interface, no watermark, NO CARS or vehicles anywhere, NO people, NO character. Empty racetrack, to composite our own cars in code.

## src/speed/observatory.webp

全员舞台星象台背景使用内置 image_gen 生成，转换为 WebP。角色沿用原有图层，配饰沿用办公室素材。

Use case: stylized-concept. A lavish original anime fantasy background illustration for a squad formation screen. Wide 3:2 landscape. An EMPTY floating royal astronomical observatory terrace above a sea of clouds at blue hour. View straight on at eye level, perfectly symmetrical architecture shot, breathtaking sense of height. A luminous pastel peach and rose horizon with very distant spired European fantasy city, mountains and clouds across the LOWER THIRD. Rich indigo-to-blue sky with a sweeping faint stardust band, a few bright stars, two delicate shooting stars. A slender pale golden crescent moon high off center. At the far left and right edges ONLY are exquisitely designed ornate fluted dark midnight blue marble pillars with brass edges, fine arched golden astronomical brass rings curve inward from upper corners, a tiny warm hanging crystal lantern at either edge. Center 85% of the picture is open sky, mid-value sapphire, uncluttered to silhouette three characters to be added later. A WIDE continuous dark polished midnight-blue reflective stone floor across bottom 24% of frame, glints of gold inlaid circular celestial enamel and intricate star-chart engravings in flat perspective reflecting some gold/peach sunset along its rear edge. No furniture, no railing, no separate platforms, no steps, no people. Delicate line art, refined premium Japanese animated feature background painting, painterly cloud forms, crisp details and lacquered metal highlights, elegant restrained color. This is only an environment, no borders, no UI overlays, no iconography, no writing, no text and no characters.
