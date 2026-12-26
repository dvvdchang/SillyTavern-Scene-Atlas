# 第三方组件和地图署名

行迹的浏览器端直接使用下列随附的 JavaScript 模块。版本从 npm 官方仓库取得，按对应版本元数据的 SHA-512 完整性字段校验压缩包，提取运行文件和原许可声明，不执行包安装脚本。

| 组件 | 版本 | 用途与改动 | 许可 |
| --- | --- | --- | --- |
| [MapLibre GL JS](https://www.npmjs.com/package/maplibre-gl/v/6.23.1) | 6.23.1 | 高清矢量地图，使用 dist 中的主模块与 worker，移除源映射尾注。界面样式由行迹提供。 | [BSD-3-Clause 及随附声明](vendor/maplibre-gl.LICENSE.txt) |
| [@mapbox/vector-tile](https://www.npmjs.com/package/@mapbox/vector-tile/v/2.0.4) | 2.0.4 | 解析地图要素，点几何依赖改为相对路径 | [BSD-3-Clause](vendor/vector-tile.LICENSE.txt) |
| [@mapbox/point-geometry](https://www.npmjs.com/package/@mapbox/point-geometry/v/1.1.0) | 1.1.0 | 点几何运算 | [ISC](vendor/point-geometry.LICENSE.txt) |
| [pbf](https://www.npmjs.com/package/pbf/v/4.0.1) | 4.0.1 | 解码矢量图块 | [BSD-3-Clause](vendor/pbf.LICENSE.txt) |

保留以上许可文件。项目 MIT 许可仅适用于本项目原创部分。

## 数据与服务

- 矢量地图由 [OpenFreeMap](https://openfreemap.org/) 提供。使用 Liberty 和 Positron 在线样式，行迹在浏览器内调整中文标注、暗色配色与可见图层。地物分类参考 © [OpenMapTiles](https://openmaptiles.org/docs/schema/)。
- 地图和截图地理数据 © [OpenStreetMap 贡献者](https://www.openstreetmap.org/copyright)，数据按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供。经典底图遵循 [OSM 图块使用政策](https://operations.osmfoundation.org/policies/tiles/)。
- 地名与周边服务由 [Photon](https://github.com/komoot/photon) 提供，公共实例仅适合低频试用。区域偏好使用 [Location Bias](https://github.com/komoot/photon/blob/master/docs/api-v1.md#location-bias)。
- 卫星和地形图片由用户另行选择有权使用的来源。请按各图源许可配置署名和用量，不把图片或密钥随扩展分发。

## 地表高程与峰顶标注

- 现实图的可选高程使用 [Mapzen Terrain Tiles，AWS 开放数据登记页](https://registry.opendata.aws/terrain-tiles/)，由浏览器读取 [Terrarium PNG 高程数值](https://github.com/tilezen/joerd/blob/master/docs/formats.md#terrarium)。不随扩展打包地表数据或外部库。峰顶标注来自 [OpenMapTiles 的 mountain_peak 图层](https://openmaptiles.org/docs/schema/#mountain_peak)中以米表示的 `ele` 字段。
- 数据源的地区、版权及许可各异。详见 [Mapzen / Tilezen 的完整高程署名与来源](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) 和 [数据源说明](https://github.com/tilezen/joerd/blob/master/docs/data-sources.md)。使用地图截图或另行分发数据时请保留相应来源声明。
- 高程数据贡献者包括 USGS（3DEP、GMTED2010、SRTM）、NOAA（ETOPO1）、欧盟 Copernicus（EU-DEM）、Geoscience Australia © Commonwealth of Australia 2017、奥地利开放数据计划（DGM Österreich）、加拿大政府开放许可数据、墨西哥 INEGI（Continental relief，2016）、Land Information New Zealand © Crown copyright 2011、挪威 © Kartverket、英国 © Environment Agency 2015。ArcticDEM 基于 DigitalGlobe 影像，由美国 NSF 资助（1043681、1559691、1542736）。
- 这些高度用于叙事中的地表估计，不表示室内楼层、实际可见范围或通行许可。打开外部地形底图和启用高程采样是两个独立选择。
