# 数据来源、许可与访问

## Eye2Sky

Schmidt, T., Stührenberg, J., Blum, N., Lezaca, J., Hammer, A., Wilbert, S., Nouri, B., Schroedter-Homscheidt, M., Heinemann, D., & Vogt, T. (2024). *Eye2Sky dataset – All-sky images and meteorological measurements* (1.0), German Aerospace Center (DLR). DOI [10.5281/zenodo.12804613](https://zenodo.org/records/12804613).

原始天空影像、相机标定和 mask 来自 [Eye2Sky 文件服务](https://eye2sky.de/data/)。[影像许可](https://eye2sky.de/data/license/)为 [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)。再分发原始影像及其裁剪/接触表时保留署名、来源、许可及变更说明，衍生图像采用同一许可。本仓库清单记录了所做缩略、mask 和标注；原始大文件与接触表在外置缓存。标注数据在本目录采用 CC BY-SA 3.0，与代码许可分开。

本卡没有取得或混入地面气象/云高仪数据；其 [CDLA Sharing 1.0](https://cdla.dev/sharing-1-0/) 许可仅作为后续使用的明确来源记录。[数据说明](https://eye2sky.de/data/data_description/index.html)记载时间为 UTC、曝光切换后第一帧排除和残留鸟/虫/污物。真实 ZIP 使用 BZIP2 压缩，文件名也出现 `YYYYMMDDHHMMSS_EXP.jpg`，准备程序同时识别说明中的带下划线形式。

像素几何依据 [DLR-SF Sky-Imaging OCam 实现](https://github.com/DLR-SF/Sky-Imaging/blob/main/asi_core/camera/ocam.py) 的轴约定，以多项式与欧拉旋转方程重新实现；没有将该库作为产品依赖。外部方位由独立太阳星历对比检查并记录成功或未验证的配置。Python Astral 3.2 提供日落/太阳星历，日落起止计算与天气预报分开。

## NOAA GFS

原始数据为 NOAA/NCEP 的 `gfs.tCCz.pgrb2.0p25.fFFF`，来自 [NOAA 公共 S3 档案](https://registry.opendata.aws/noaa-gfs-bdp-pds/)，产品字段依据 [NCEP 官方目录](https://www.nco.ncep.noaa.gov/pmb/products/gfs/)。NODD 数据可公开使用，保留 NOAA/NCEP 来源；本项目的空间裁剪与适配不称为 NOAA 原始未改动产品，不暗示官方背书。

每个对象保留 HEAD 响应、ETag、Last-Modified、原始 idx、逐 GRIB 消息的 Range、SHA-256、原始字段/层/单位与有效时间。原始 S3 Last-Modified 必须早于该例观测起点；若对象曾被事后重写则拒绝用它证明历史公开可用。当前抓取时间不能充当 2022 年发布时刻。

## CAMS 历史 AOD

采用 [CAMS global atmospheric composition forecasts](https://ads.atmosphere.copernicus.eu/datasets/cams-global-atmospheric-composition-forecasts?tab=overview) 的2022年原始业务预报，total aerosol optical depth at550nm、forecast类型、明确起报/提前量，不使用analysis/reanalysis或当前API替代。用户2026-11-16完成本机ADS配置并确认许可接受；数据许可为该数据集的CC BY署名条款，来源为ECMWF/Copernicus Atmosphere Monitoring Service。凭据和签名下载URL不进入研究资产。

实际本地128场记录见cams/records.json，下载原始GRIB保留SHA-256。历史可得性采用 [ECMWF官方运行说明2021-10-13版本40](https://confluence.ecmwf.int/rest/api/content/212454117?expand=version,body.storage&version=40) 的00UTC运行10UTC前可用上界；保留原版本响应。此为当时运行政策，不冒充逐起报分发回执。所有例均检查该上界早于观测起点。空间补充同批日期/lead另记cams/spatial.json和records-spatial.json。

## sflux辐射物理

[NOAA/NCEP RRTMG短波源程序](https://www.emc.ncep.noaa.gov/NEMS/doxygenDoc/20180327_PhysicsDoc/physics/docs/doc/html/radsw__main_8f_source.html) 表明输入通量含太阳余弦，直射/散射分量为水平面向下能流。VBDSF+NBDSF、VDDSF+NDDSF仅在同网格、run、单位和统计区间相加；0.2–12.2µm波段的UV+VIS/NIR分区按源程序处理跨界带，并非纯相机可见能量。原HTML及其原版权声明在缓存，仓库存行号/释义和闭合数值：radiation-physics-source.json、radiation-derived.json。

来源在2026-11-16核实。实际观测站均为德国西北部；没有中国地域观测评价。
