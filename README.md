# Bird Batch Tools

一个用于 Premiere Pro 的 UXP 插件，批量处理拍鸟视频剪辑。

## 功能概述

每一种鸟按时间顺序由"一到几段视频 + 几张照片"组成一个重复单元。插件把以下机械工作自动化：

1. **调整照片长度和位置，缩放照片铺满画面**
   - 把 V1 上所有照片统一为指定时长（默认 3s）
   - 消除 V1 上所有素材之间的空隙，首尾相连
   - 视频同步移动的时候，带着 A1 上链接在一起的原声一起挪
   - 每张照片的 Motion → Scale 自动调到"刚好铺满画面（宽高里取大的缩放比，可能裁掉一点）"

2. **在视频→照片边界处添加 Dip to White 转场**
   - 每组最后一段视频的**末尾**加一个 0.2s（可调）的单边 Dip to White
   - 仅作用于视频侧（不跨到照片），兼容视频上已加 Stabilize 的情形
   - 尾部"无后续照片的收尾视频"自动跳过
   - 幂等：检测到视频末端已有转场会跳过，可随时重跑

3. **添加 Text Layer（MOGRT）**
   - 每组照片区间插入一个自定义 MOGRT
   - 从视频文件名自动提取鸟名（规则：去掉尾部"字母+数字"的相机编号，例如 `乌鸫C0079.MP4` → `乌鸫`）
   - 从照片 EXIF 的 `DateTimeOriginal` 读取拍摄时间；缺失时回退到文件创建时间
   - 根据照片拍摄时间，在你配置的**多地点时间表**里匹配对应地点
   - 把 MOGRT 模板里三个占位符（`_NAME_` / `_LOCATION_` / `_DATE_`）替换成真实值后再插入（见下文【模板要求】）
   - 幂等：V2 同段已有内容会跳过

4. **添加快门音效**
   - 每张照片开始处在 A2 用 overwrite 方式写入 `shutter.wav`
   - 幂等：对应位置已有音频会跳过

## 环境要求

- Premiere Pro **25.6 或以上**
- 在 PPro 偏好设置里**启用 Developer Mode**，重启 PPro
- **UXP Developer Tool 2.2+**
- After Effects（仅用于**一次性制作**文字模板，之后不需要）

## 安装

1. 把整个项目目录克隆或复制到本地
2. 打开 UXP Developer Tool
3. 点 `Add Plugin...`，指向项目根目录的 `manifest.json`
4. 点 Load 或 `···` → `Load`
5. 在 PPro 里打开：`Window → Plugins → Bird Batch Tools`

每次改了代码后在 UXP DT 里点 Reload 即可生效。

## 项目目录结构

插件假定你的 PPro 工程目录下存在以下结构：

```
<你的工程根目录>/
├── <工程>.prproj
└── template/
    ├── birdinfo.mogrt   ← 文字模板（见下文制作方法）
    └── shutter.wav      ← 快门音效
```

这两条资源路径在代码里写死为相对于 `.prproj` 的 `../template/birdinfo.mogrt` 和 `../template/shutter.wav`。如果你的工程组织方式不同，可以改 `main.js` 里 `getConfig()` 的 `mogrtRelPath` / `shutterRelPath`。

## 模板制作（**必读**）

### 文字模板 `template/birdinfo.mogrt`

由于当前 UXP SDK 不能直接写 MOGRT 的文本参数，插件采用"**修改 MOGRT 文件字节**"的方式注入文字。因此模板必须按以下约定制作：

1. **在 After Effects 里**新建一个 comp（尺寸和你的 sequence 一致，例如 `3240×2160`）
2. 布局设计：
   - 一个 text layer 显示鸟名
   - 一个 shape layer 作为分割线
   - 一个 text layer 显示"地点 + 日期"两行（用 `\r` 在同一 layer 内换行；行间距和字号可单独调）
   - 一个 shape layer 在最底层做半透明灰色背景（想做自适应宽度可用 `sourceRectAtTime` 表达式绑定到鸟名 layer 的宽度）
3. 在每个 text layer 的 **Source Text** 里填入**占位符**：
   - 鸟名 layer → `_NAME_`
   - 地点/日期 layer → `_LOCATION_\r_DATE_`（在 AE 里就直接按 Enter 换行）
4. 打开 `Window → Essential Graphics`，把两个 text layer 的 `Source Text` 分别拖进去，命名为 `Name` 和 `LocationDate`（名字可自定义，但只有暴露出来 AE 才会把占位符保存到 `definition.json`）
5. 面板底部 `Export Motion Graphics Template...`，保存为 `<工程>/template/birdinfo.mogrt`

> **为什么必须用 AE 而不能用 PPro？** PPro 2024+ 移除了 Essential Graphics 的编辑 UI，没有办法把文字暴露为可编辑参数；AE 的 Essential Graphics 面板仍然完整。

### 快门音效 `template/shutter.wav`

准备一个短促的快门咔嚓声（几十到几百毫秒），保存为 `template/shutter.wav`。

## 使用流程

### 工作前提

在开始用插件之前，**手动完成以下部分**（无法自动化）：

1. 按时间顺序把视频和照片依次放到 **V1**
2. 对每段视频做好进出点裁剪
3. 视频可以有空隙，插件后面会关掉；视频顺序必须正确（同一只鸟的视频连续、后面跟同鸟的照片）
4. 视频文件名遵循 `<鸟名><字母><数字>.<扩展>`，例如 `红头长尾山雀C0077.MP4`；相机默认的编号格式通常都符合

### 打开面板

`Window → Plugins → Bird Batch Tools`，面板从上到下：

- 照片时长（秒）
- 转场时长（秒）
- 地点输入区：时间输入框（空时隐藏）+ 地点名 + 添加按钮
- 已添加的地点列表（每条可删除）
- 四个操作按钮（顺序执行步骤 1 → 4）
- 日志区 + "保存日志到文件"按钮

### 配置多地点

插件根据每张照片的 EXIF 拍摄时间，判断属于哪个地点。地点列表按时间顺序分段：

- **第一条地点**（列表为空时添加）：不用输入时间，作为"起始/默认"地点
- **之后每加一条**：需要给出该地点的起始时间
  - 同一天拍的素材，只写**时间**，例如 `13:30`
  - 跨日期或要指定日期，写完整格式，例如 `2026/4/18 13:30`

匹配规则：对每张照片，从所有地点里挑"起始时间 ≤ 照片拍摄时间"里最靠近的那一条。

**举例**：
```
(起始)          上海中山公园
13:30           上海炮台湾湿地公园
```
- EXIF 时间 09:15 的照片 → 上海中山公园
- EXIF 时间 14:08 的照片 → 上海炮台湾湿地公园

### 四步操作顺序

**严格按 1 → 2 → 3 → 4 的顺序**，前一步改动会影响后续步骤的前置条件：

#### 步骤 1：调整照片长度并连起来

点 `1. 调整照片长度并连起来` 按钮：
- V1 上的照片全部改成指定时长
- V1 上所有素材首尾相连（视频保持原时长）
- 每张照片的 Motion → Scale 自动算成铺满画面的比例
- V1 视频移动时，A1 上同起点的原声一起挪

> 之后就可以在 PPro 里给视频加 Stabilize 或别的效果，不会影响后续步骤。

#### 步骤 2：添加 Dip to White

点 `2. 添加 Dip to White`：
- 每组"最后一段视频"的末尾加一个单边 Dip to White
- 尾部"没有后续照片的收尾视频"不加
- 已有转场的视频会跳过，可以随时重跑

#### 步骤 3：添加 Text Layer

点 `3. 添加 Text Layer`：
- 每组照片区间在 V2 插入一个 MOGRT
- 插入前，读取模板 → 替换 `_NAME_` / `_LOCATION_` / `_DATE_` → 存成临时文件 → 从临时文件插入 → 清理临时文件
- **原 `birdinfo.mogrt` 不会被修改**
- V2 对应区间已有内容会跳过

#### 步骤 4：添加快门音效

点 `4. 添加快门音效`：
- 每张照片起点在 A2 用 overwrite 写入 `shutter.wav`
- 第一次运行会自动导入 `shutter.wav` 到项目；之后复用已导入的
- A2 对应起点已有音频会跳过

## 日志复制

受 UXP 3P 插件限制，面板内的日志**不能选中**、剪贴板 API 也被禁用。用日志区下方的 **"保存日志到文件"** 按钮：日志会写到 `<工程目录>/bird-batch-tools.log`，TextEdit 打开即可随意复制/搜索。

## 故障排查

| 现象 | 可能原因 |
|------|---------|
| 点按钮没反应，日志没出现 | UXP DT 里 Reload 一下；Console 里看是不是主脚本加载失败 |
| "V1 轨道上没有素材" | 素材不在 V1，或者 PPro 语言导致轨道识别差异 |
| "未找到 Dip to White" | PPro 语言不同，日志里会列出所有可用转场；按名字改 `addDipToWhiteTransitions` 里的正则 |
| 插入 MOGRT 后文字还是占位符 | 模板里占位符拼错（必须是 `_NAME_` / `_LOCATION_` / `_DATE_`）；或 AE 导出时没把 Source Text 暴露到 EG 面板 |
| 照片 scale 没调 | 无法读取照片源文件路径，日志有提示；可能是项目里照片被离线或者路径里含特殊字符 |
| 日期读不到 | 原始 JPG 缺 EXIF `DateTimeOriginal`（被再导出/压缩过的常出现），插件会回退到文件创建时间 |
| Premiere 在步骤 2 崩溃 | 概率性；重启 PPro 后再点一次，已添加的转场会被识别，插件只补没加完的 |

## 代码结构

- `manifest.json` — UXP 插件清单，声明 `localFileSystem: fullAccess` 权限
- `index.html` — 面板 UI
- `style.css` — 样式
- `main.js` — 全部逻辑：
  - 时间 / 素材识别（`tickToSeconds`、`collectV1OrderedItems`、`detectBirdBlocks` 等）
  - 步骤 1-4 的实现
  - **内嵌纯 JS 的 ZIP 解析/重建 + DEFLATE 解压 + STORED 压缩**（用于修改 `.mogrt` 里的 `definition.json`）
  - **内嵌 UTF-8 编解码 + 最小 EXIF 解析器**（UXP 没有 `TextDecoder`、也没 EXIF 库）

## 已知限制

- **MOGRT 文本写入**依赖解压/改 JSON/重压缩 ZIP。Adobe 如果某天修好了 UXP 的 MOGRT Capsule Text 参数 API，可以把 `addBirdTextLayers` 改回直接调 `createKeyframe`/`createSetValueAction`，省掉二进制替换
- 插件只处理 **V1 / V2 / A1 / A2** 这四条轨道。如果你的工程需要更多轨道，要改 `getConfig` 里的 track 索引
- 步骤 1 已经处理了 V1 视频和 A1 原声的同步移动。**如果你在步骤 1 跑完之后才加了额外音频，再次运行步骤 1 会让那些音频错位**。建议工作流程就是 1 → 2 → 3 → 4，不要反复切换
