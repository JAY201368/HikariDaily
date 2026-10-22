# 正式网页物件素材与发布门禁

2026-10-23 · T09。以下文件从独立视觉原型逐字节复制到正式应用；未修改原图。仅供本地设计评审，**公开使用许可尚未核实，发布前必须逐项确认授权或替换**。用户提供参考、无商标和生成图片均不等于已取得公开发布权。

| 正式路径 | 原型路径与来源 | 用途 |
| --- | --- | --- |
| objects/backpack-photo-v2.png | prototype/assets/backpack-photo-v2.png；原型主代理内置 imagegen 新生成，无品牌空袋，1359×1157 RGBA | 完整包体后层 |
| objects/backpack-photo-mid.png、backpack-photo-front.png | 同名原型文件；split-backpack.py 对完整包体二值 alpha 选择，保留原画布和像素 | 同画布内袋与前袋物理遮挡 |
| objects/wind-photo-v3.png | prototype/assets/wind-photo-v3.png；内置 imagegen 基于 wind-photo-v2.png 编辑，后者源自用户参考 weather-meter.webp | 开放叶轮风温湿仪外壳；空窗数据为 DOM |
| objects/solar-direction-v1.png | prototype/assets/solar-direction-v1.png；内置 imagegen 原创太阳方向器材 | 方位/高度为正式 Briefing 的天文计算，非设备朝向 |
| objects/light-meter-v2.png | prototype/assets/light-meter-v2.png；内置 imagegen 受光罩手持表插图及背景移除 | 条件性光照解释，无实测曝光数值 |
| textures/paper-texture.webp | prototype/assets/paper-texture.webp；更早源为 temp/refs/gpt-prototype/assets/paper-texture.webp，作者及授权链未知 | 纸张/背景纹理 |
| textures/riverside-film.webp | prototype/assets/riverside-film.webp；更早源为 temp/refs/gpt-prototype/assets/riverside-film.webp，作者及授权链未知 | 江岸氛围参考；不是所选地点实况或预测 |
| textures/paper-crease-v.svg、paper-crease-h.svg | 同名原型文件；原型原创 CSS/SVG 折痕 | 浅旧折痕，可供下一阶段时间轴复用 |

报刊版式、CSS/DOM气象记录卡、无链24h表盘、黄手册、胶片罐与线描，依据原型最终方案移植为生产 React/CSS。三件器材文字为安全 DOM，真实天气结论只来自正式 Briefing。没有复制原型 globals、夹具或 solar.js。字体为本机系统宋体/系统无衬线/等宽栈，无第三方 CDN 或字体下载；没有复制字体文件。

完整历史生成过程及限制：仓库 prototype/assets/PROVENANCE.md、T06-IMAGEGEN-PROMPTS.md、T06A-IMAGEGEN-PROMPTS.md。生成过程记录不替代权利核实。当前未恢复旧气压/日射/GPS素材或链条；也未调用新的 imagegen。气象来源署名与许可由页面来源说明单独呈现，素材许可不代表数据服务用途已核实。
