# 策划物件生成素材

使用内置 `image_gen` 生成。当前策划簿采用用户2026-11-13确认的深墨绿哑光厚纸封面、米色缝线和暖白双页；Agent拍纸本沿用2026-10-28确认的棕色顶部装订。这里保留原始RGBA、旧生成来源与逐字提示词，未修改像素或透明通道。

- `sewn-journal-open-v1.png`：2026-11-13生成的纸封缝线手账双页；旧双页图仅作对称俯视构图参考，皮革、金属环、打孔和厚封壳全部替换为薄纸封、自然中缝与棉线。用于空白／未登录／编辑状态、开合承托及翻叶纸面。逐字提示词见 [sewn-journal-open.prompt.txt](sewn-journal-open.prompt.txt)。
- `sewn-journal-closed-v1.png`：以新展开图为同一本手账的材质与身份参考，补齐闭合正面；用于背包取用入口与绕书脊翻开的双面纸封。逐字提示词见 [sewn-journal-closed.prompt.txt](sewn-journal-closed.prompt.txt)。
- `agent-pad-v1.png`：沿用的独立顶部装订小本。用户提供的照片仅用于顶部黑边、棕色装订带、纸张与页叠风格参考，没有复制品牌、文字或手写内容。

以下活页册原图仅保留为生成来源，已退出正式策划簿界面：

- `loose-leaf-binder-v1.png`：写实深绿皮革、缝线与黄铜环，左侧资料袋、右侧空白活页。沿用项目皮革摄影器材的质感。
- `closed-binder-v1.png`：以旧打开活页夹为材质／身份参考生成的闭合皮面／黄铜活页册。完整逐字提示词见 [closed-binder.prompt.txt](closed-binder.prompt.txt)。
- `two-page-spread-v2.png`：按用户手绘图补齐的旧绿皮面／黄铜环双页。完整逐字提示词见 [two-page-spread.prompt.txt](two-page-spread.prompt.txt)。

界面文字、编辑区域和操作使用真实 DOM，不烧录进图片。生成标识、文件摘要及提示词的规范化描述见 [GENERATION.json](GENERATION.json)；规范化描述不冒充此前调用的逐字提示词。生成过程及用户提供参考不替代公开使用权核实，现有发布边界见 [正式资源记录](../../PROVENANCE.md)。
