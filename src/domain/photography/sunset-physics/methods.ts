/**
 * 文件作用：登记物理晚霞模型的参考资料、近似假设和稳定标识，供分析结果说明光路、云场和时间等建模取舍。
 *
 * 模块调用关系：
 * - 上游调用方：sunset-physics/index 把参考资料与近似清单附到物理晚霞评估。
 * - 下游依赖：无项目内部依赖。
 */
export const PHYSICAL_SUNSET_REFERENCES = [
  { id: "R1", url: "https://sunsetbot.top/halo/posts/2026/huo-shao-yun-yu-bao-jiao-cheng-zhang-jie-yi/", use: "§1.2球面云层/地影几何；§1.3光路消光、瑞利波长关系与指数气溶胶层。已查看原图5、170、172、220、256、264。" },
  { id: "R2", url: "https://earth.gsfc.nasa.gov/climate/data/deep-blue/science", use: "AOD为垂直柱积分；Ångström波长幂律；AOD不能给出实际垂直剖面。" },
  { id: "R3", url: "https://darktarget.gsfc.nasa.gov/atbd-aerosol-optics-and-retrieval-strategy", use: "气溶胶以近地层为主，典型尺度高度2–3km；本模型选定2km并供校准。" },
  { id: "R4", url: "https://sunsetbot.top/halo/posts/2026/huo-shao-yun-yu-bao-jiao-cheng-zhang-jie-si/", use: "大气截面、云边界与前后完整序列共同判断方向和持续时间。" },
  { id: "R5", url: "https://confluence.ecmwf.int/pages/viewpage.action?pageId=226496389", use: "位势高度与几何高度的球面重力换算；本模型以固定地球半径近似参考半径。" },
];
/** Every non-observed physical or decision assumption has a stable ID, method
 * version, declared units/parameters and a calibration surface in parameters.ts. */
export const PHYSICAL_SUNSET_APPROXIMATIONS = [
  { id: "A01", description: "球形地球与直线平行太阳光；不计算折射、太阳圆面、建筑和细地形。地面取输入格点海拔的空间插值。位势高度按固定半径换算成海平面几何高度。", referenceIds: ["R1", "R5"] },
  { id: "A02", description: "固定方位与仰角网格以立体角加权；格点内使用中心射线，云层位置最多迭代六次并要求1米收敛。每段几何中点积分，天气保持原始输出支持区间，未生成更细天气。", referenceIds: ["R1", "R4"] },
  { id: "A03", description: "在二维球心投影平面上对真实采样点构建 Delaunay 三角网，在采样凸包内按重心权重插值；参与插值的顶点距离受 maximumInterpolationKm 限制。", referenceIds: [] },
  { id: "A04", description: "压力层以相邻几何高度中点划分体积，最低有效层延至格点地面、最高有效层延至配置云顶；这不是实测云底云顶。地下层剔除，缺邻层不补边界。", referenceIds: ["R1"] },
  { id: "A05", description: "云覆盖量单独作为覆盖分数。缺云水/冰水和粒径时，另设条件云内消光系数与沿光路相关长度，以混合透射计算灰色有效消光；这是可校准云光学代理。受光源体积用一次边界散射代表，最多免除端点一个相关长度内的同层自消光，后续同层照常消光。", referenceIds: [] },
  { id: "A06", description: "瑞利大气采用指数密度和550nm海平面消光系数，按波长负四次方变化并截断于配置大气顶。", referenceIds: ["R1"] },
  { id: "A07", description: "550nm整柱AOD按格点地面以上指数剖面归一化至配置气溶胶顶，尺度高度与Ångström指数为参数；云场地面近似气溶胶柱底，未观测实际垂直剖面。气溶胶顶以上的剩余尾项被截断。", referenceIds: ["R1", "R2", "R3"] },
  { id: "A08", description: "以450/550/650nm三条等强入射带和各向同性单次灰云散射计算相对辐亮度，未计算多次散射、臭氧/水汽吸收、视觉适应或相机响应；颜色为波段相对表现。", referenceIds: ["R1", "R2"] },
  { id: "A09", description: "鲜艳度与可见亮度组合成分层条件分值；同视线各层以1−∏(1−q层)合成可着色条件，未知层贡献下界0但保持未知状态。五档阈值、范围阈值和持续性系数为自建参数。整体按全部天空面积和全部评价时长积分，不以局部峰值替代整体。", referenceIds: ["R4"] },
  { id: "A10", description: "地面水平辐射不等同云底入射光，长区间辐射均值不用于缩放暮光云色。推荐资格复用逐来源天气风险；长累计降水不均摊为一小时量。", referenceIds: [] },
  { id: "A11", description: "云高、云量与气溶胶分别使用对应来源格点的 Delaunay 三角网。原生格点未核实时，使用来源报告的参考坐标并保留未核实状态。凸包外、参与插值的顶点超出距离上限、字段缺失分别记录。", referenceIds: [] },
  { id: "A12", description: "逐字段按来源、模型和起报身份配对；最新组合预报保留组合起报标识，未提供的单次起报时间没有补造。缺少可配对起报身份的字段保持未知。", referenceIds: [] },
];
