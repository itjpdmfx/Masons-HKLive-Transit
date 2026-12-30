import type { UnifiedRoute, UnifiedStop } from '../../shared/types.js';

export interface MtrStationMeta {
  code: string;
  nameTc: string;
  nameSc: string;
  nameEn: string;
  lat: number;
  lng: number;
  lines: string[];
}

export interface MtrLineMeta {
  code: string;
  nameTc: string;
  nameSc: string;
  nameEn: string;
  color: string;
  upLabelTc: string;
  upLabelEn: string;
  downLabelTc: string;
  downLabelEn: string;
  stations: string[];
  branches?: string[][];
}

export const MTR_STATIONS: Record<string, MtrStationMeta> = {
  // Tsuen Wan Line / Island Line / Central Core
  CEN: { code: 'CEN', nameTc: '中環', nameSc: '中环', nameEn: 'Central', lat: 22.2819, lng: 114.1581, lines: ['TWL', 'ISL'] },
  ADM: { code: 'ADM', nameTc: '金鐘', nameSc: '金钟', nameEn: 'Admiralty', lat: 22.2790, lng: 114.1647, lines: ['TWL', 'ISL', 'SIL', 'EAL'] },
  TST: { code: 'TST', nameTc: '尖沙咀', nameSc: '尖沙咀', nameEn: 'Tsim Sha Tsui', lat: 22.2975, lng: 114.1722, lines: ['TWL'] },
  JOR: { code: 'JOR', nameTc: '佐敦', nameSc: '佐敦', nameEn: 'Jordan', lat: 22.3049, lng: 114.1717, lines: ['TWL'] },
  YMT: { code: 'YMT', nameTc: '油麻地', nameSc: '油麻地', nameEn: 'Yau Ma Tei', lat: 22.3132, lng: 114.1706, lines: ['TWL', 'KTL'] },
  MOK: { code: 'MOK', nameTc: '旺角', nameSc: '旺角', nameEn: 'Mong Kok', lat: 22.3193, lng: 114.1694, lines: ['TWL', 'KTL'] },
  PRE: { code: 'PRE', nameTc: '太子', nameSc: '太子', nameEn: 'Prince Edward', lat: 22.3245, lng: 114.1683, lines: ['TWL', 'KTL'] },
  SSP: { code: 'SSP', nameTc: '深水埗', nameSc: '深水埗', nameEn: 'Sham Shui Po', lat: 22.3307, lng: 114.1622, lines: ['TWL'] },
  CSW: { code: 'CSW', nameTc: '長沙灣', nameSc: '长沙湾', nameEn: 'Cheung Sha Wan', lat: 22.3354, lng: 114.1563, lines: ['TWL'] },
  LCK: { code: 'LCK', nameTc: '荔枝角', nameSc: '荔枝角', nameEn: 'Lai Chi Kok', lat: 22.3372, lng: 114.1483, lines: ['TWL'] },
  MEF: { code: 'MEF', nameTc: '美孚', nameSc: '美孚', nameEn: 'Mei Foo', lat: 22.3380, lng: 114.1376, lines: ['TWL', 'TML'] },
  LAK: { code: 'LAK', nameTc: '荔景', nameSc: '荔景', nameEn: 'Lai King', lat: 22.3484, lng: 114.1261, lines: ['TWL', 'TCL'] },
  KWF: { code: 'KWF', nameTc: '葵芳', nameSc: '葵芳', nameEn: 'Kwai Fong', lat: 22.3569, lng: 114.1279, lines: ['TWL'] },
  KWH: { code: 'KWH', nameTc: '葵興', nameSc: '葵兴', nameEn: 'Kwai Hing', lat: 22.3632, lng: 114.1312, lines: ['TWL'] },
  TWH: { code: 'TWH', nameTc: '大窩口', nameSc: '大窝口', nameEn: 'Tai Wo Hau', lat: 22.3708, lng: 114.1251, lines: ['TWL'] },
  TSW: { code: 'TSW', nameTc: '荃灣', nameSc: '荃湾', nameEn: 'Tsuen Wan', lat: 22.3736, lng: 114.1178, lines: ['TWL'] },

  // Island Line
  KET: { code: 'KET', nameTc: '堅尼地城', nameSc: '坚尼地城', nameEn: 'Kennedy Town', lat: 22.2812, lng: 114.1289, lines: ['ISL'] },
  HKU: { code: 'HKU', nameTc: '香港大學', nameSc: '香港大学', nameEn: 'HKU', lat: 22.2840, lng: 114.1355, lines: ['ISL'] },
  SYP: { code: 'SYP', nameTc: '西營盤', nameSc: '西营盘', nameEn: 'Sai Ying Pun', lat: 22.2858, lng: 114.1426, lines: ['ISL'] },
  SHW: { code: 'SHW', nameTc: '上環', nameSc: '上环', nameEn: 'Sheung Wan', lat: 22.2864, lng: 114.1516, lines: ['ISL'] },
  WAC: { code: 'WAC', nameTc: '灣仔', nameSc: '湾仔', nameEn: 'Wan Chai', lat: 22.2775, lng: 114.1731, lines: ['ISL'] },
  CAB: { code: 'CAB', nameTc: '銅鑼灣', nameSc: '铜锣湾', nameEn: 'Causeway Bay', lat: 22.2803, lng: 114.1851, lines: ['ISL'] },
  TIH: { code: 'TIH', nameTc: '天后', nameSc: '天后', nameEn: 'Tin Hau', lat: 22.2827, lng: 114.1917, lines: ['ISL'] },
  FOH: { code: 'FOH', nameTc: '炮台山', nameSc: '炮台山', nameEn: 'Fortress Hill', lat: 22.2882, lng: 114.1936, lines: ['ISL'] },
  NOP: { code: 'NOP', nameTc: '北角', nameSc: '北角', nameEn: 'North Point', lat: 22.2908, lng: 114.2007, lines: ['ISL', 'TKL'] },
  QUB: { code: 'QUB', nameTc: '鰂魚涌', nameSc: '鲗鱼涌', nameEn: 'Quarry Bay', lat: 22.2879, lng: 114.2096, lines: ['ISL', 'TKL'] },
  TAK: { code: 'TAK', nameTc: '太古', nameSc: '太古', nameEn: 'Tai Koo', lat: 22.2846, lng: 114.2165, lines: ['ISL'] },
  SWH: { code: 'SWH', nameTc: '西灣河', nameSc: '西湾河', nameEn: 'Sai Wan Ho', lat: 22.2820, lng: 114.2220, lines: ['ISL'] },
  SKW: { code: 'SKW', nameTc: '筲箕灣', nameSc: '筲箕湾', nameEn: 'Shau Kei Wan', lat: 22.2791, lng: 114.2286, lines: ['ISL'] },
  HFC: { code: 'HFC', nameTc: '杏花邨', nameSc: '杏花邨', nameEn: 'Heng Fa Chuen', lat: 22.2768, lng: 114.2397, lines: ['ISL'] },
  CHW: { code: 'CHW', nameTc: '柴灣', nameSc: '柴湾', nameEn: 'Chai Wan', lat: 22.2643, lng: 114.2371, lines: ['ISL'] },

  // Kwun Tong Line
  WHA: { code: 'WHA', nameTc: '黃埔', nameSc: '黄埔', nameEn: 'Whampoa', lat: 22.3051, lng: 114.1897, lines: ['KTL'] },
  HOM: { code: 'HOM', nameTc: '何文田', nameSc: '何文田', nameEn: 'Ho Man Tin', lat: 22.3092, lng: 114.1827, lines: ['KTL', 'TML'] },
  SKM: { code: 'SKM', nameTc: '石硤尾', nameSc: '石硖尾', nameEn: 'Shek Kip Mei', lat: 22.3320, lng: 114.1688, lines: ['KTL'] },
  KOT: { code: 'KOT', nameTc: '九龍塘', nameSc: '九龙塘', nameEn: 'Kowloon Tong', lat: 22.3369, lng: 114.1761, lines: ['KTL', 'EAL'] },
  LOF: { code: 'LOF', nameTc: '樂富', nameSc: '乐富', nameEn: 'Lok Fu', lat: 22.3381, lng: 114.1870, lines: ['KTL'] },
  WTS: { code: 'WTS', nameTc: '黃大仙', nameSc: '黄大仙', nameEn: 'Wong Tai Sin', lat: 22.3417, lng: 114.1939, lines: ['KTL'] },
  DIH: { code: 'DIH', nameTc: '鑽石山', nameSc: '钻石山', nameEn: 'Diamond Hill', lat: 22.3400, lng: 114.2016, lines: ['KTL', 'TML'] },
  CHH: { code: 'CHH', nameTc: '彩虹', nameSc: '彩虹', nameEn: 'Choi Hung', lat: 22.3348, lng: 114.2089, lines: ['KTL'] },
  KOB: { code: 'KOB', nameTc: '九龍灣', nameSc: '九龙湾', nameEn: 'Kowloon Bay', lat: 22.3235, lng: 114.2141, lines: ['KTL'] },
  NTK: { code: 'NTK', nameTc: '牛頭角', nameSc: '牛头角', nameEn: 'Ngau Tau Kok', lat: 22.3155, lng: 114.2190, lines: ['KTL'] },
  KWT: { code: 'KWT', nameTc: '觀塘', nameSc: '观塘', nameEn: 'Kwun Tong', lat: 22.3122, lng: 114.2264, lines: ['KTL'] },
  LAT: { code: 'LAT', nameTc: '藍田', nameSc: '蓝田', nameEn: 'Lam Tin', lat: 22.3067, lng: 114.2331, lines: ['KTL'] },
  YAT: { code: 'YAT', nameTc: '油塘', nameSc: '油塘', nameEn: 'Yau Tong', lat: 22.2977, lng: 114.2374, lines: ['KTL', 'TKL'] },
  TIK: { code: 'TIK', nameTc: '調景嶺', nameSc: '调景岭', nameEn: 'Tiu Keng Leng', lat: 22.3042, lng: 114.2525, lines: ['KTL', 'TKL'] },

  // Tseung Kwan O Line
  TKO: { code: 'TKO', nameTc: '將軍澳', nameSc: '将军澳', nameEn: 'Tseung Kwan O', lat: 22.3075, lng: 114.2600, lines: ['TKL'] },
  HAH: { code: 'HAH', nameTc: '坑口', nameSc: '坑口', nameEn: 'Hang Hau', lat: 22.3156, lng: 114.2644, lines: ['TKL'] },
  POA: { code: 'POA', nameTc: '寶琳', nameSc: '宝琳', nameEn: 'Po Lam', lat: 22.3225, lng: 114.2581, lines: ['TKL'] },
  LHP: { code: 'LHP', nameTc: '康城', nameSc: '康城', nameEn: 'LOHAS Park', lat: 22.2958, lng: 114.2689, lines: ['TKL'] },

  // Tung Chung Line & Airport Express & Disneyland
  HOK: { code: 'HOK', nameTc: '香港', nameSc: '香港', nameEn: 'Hong Kong', lat: 22.2850, lng: 114.1581, lines: ['TCL', 'AEL'] },
  KOW: { code: 'KOW', nameTc: '九龍', nameSc: '九龙', nameEn: 'Kowloon', lat: 22.3048, lng: 114.1615, lines: ['TCL', 'AEL'] },
  OLY: { code: 'OLY', nameTc: '奧運', nameSc: '奥运', nameEn: 'Olympic', lat: 22.3178, lng: 114.1602, lines: ['TCL'] },
  NAC: { code: 'NAC', nameTc: '南昌', nameSc: '南昌', nameEn: 'Nam Cheong', lat: 22.3267, lng: 114.1534, lines: ['TCL', 'TML'] },
  TSY: { code: 'TSY', nameTc: '青衣', nameSc: '青衣', nameEn: 'Tsing Yi', lat: 22.3584, lng: 114.1070, lines: ['TCL', 'AEL'] },
  SUN: { code: 'SUN', nameTc: '欣澳', nameSc: '欣澳', nameEn: 'Sunny Bay', lat: 22.3316, lng: 114.0289, lines: ['TCL', 'DRL'] },
  TUC: { code: 'TUC', nameTc: '東涌', nameSc: '东涌', nameEn: 'Tung Chung', lat: 22.2891, lng: 113.9416, lines: ['TCL'] },
  AIR: { code: 'AIR', nameTc: '機場', nameSc: '机场', nameEn: 'Airport', lat: 22.3159, lng: 113.9365, lines: ['AEL'] },
  AWE: { code: 'AWE', nameTc: '博覽館', nameSc: '博览馆', nameEn: 'AsiaWorld-Expo', lat: 22.3216, lng: 113.9411, lines: ['AEL'] },
  DIS: { code: 'DIS', nameTc: '迪士尼', nameSc: '迪士尼', nameEn: 'Disneyland Resort', lat: 22.3156, lng: 114.0450, lines: ['DRL'] },

  // South Island Line
  OCP: { code: 'OCP', nameTc: '海洋公園', nameSc: '海洋公园', nameEn: 'Ocean Park', lat: 22.2486, lng: 114.1743, lines: ['SIL'] },
  WCH: { code: 'WCH', nameTc: '黃竹坑', nameSc: '黄竹坑', nameEn: 'Wong Chuk Hang', lat: 22.2481, lng: 114.1681, lines: ['SIL'] },
  LET: { code: 'LET', nameTc: '利東', nameSc: '利东', nameEn: 'Lei Tung', lat: 22.2423, lng: 114.1561, lines: ['SIL'] },
  SOH: { code: 'SOH', nameTc: '海怡半島', nameSc: '海怡半岛', nameEn: 'South Horizons', lat: 22.2427, lng: 114.1490, lines: ['SIL'] },

  // East Rail Line
  EXC: { code: 'EXC', nameTc: '會展', nameSc: '会展', nameEn: 'Exhibition Centre', lat: 22.2817, lng: 114.1753, lines: ['EAL'] },
  HUH: { code: 'HUH', nameTc: '紅磡', nameSc: '红磡', nameEn: 'Hung Hom', lat: 22.3029, lng: 114.1816, lines: ['EAL', 'TML'] },
  MKK: { code: 'MKK', nameTc: '旺角東', nameSc: '旺角东', nameEn: 'Mong Kok East', lat: 22.3222, lng: 114.1728, lines: ['EAL'] },
  TAW: { code: 'TAW', nameTc: '大圍', nameSc: '大围', nameEn: 'Tai Wai', lat: 22.3731, lng: 114.1786, lines: ['EAL', 'TML'] },
  SHT: { code: 'SHT', nameTc: '沙田', nameSc: '沙田', nameEn: 'Sha Tin', lat: 22.3825, lng: 114.1874, lines: ['EAL'] },
  FOT: { code: 'FOT', nameTc: '火炭', nameSc: '火炭', nameEn: 'Fo Tan', lat: 22.3953, lng: 114.1982, lines: ['EAL'] },
  RAC: { code: 'RAC', nameTc: '馬場', nameSc: '马场', nameEn: 'Racecourse', lat: 22.4004, lng: 114.2028, lines: ['EAL'] },
  UNI: { code: 'UNI', nameTc: '大學', nameSc: '大学', nameEn: 'University', lat: 22.4133, lng: 114.2102, lines: ['EAL'] },
  TAP: { code: 'TAP', nameTc: '大埔墟', nameSc: '大埔墟', nameEn: 'Tai Po Market', lat: 22.4446, lng: 114.1705, lines: ['EAL'] },
  TWO: { code: 'TWO', nameTc: '太和', nameSc: '太和', nameEn: 'Tai Wo', lat: 22.4511, lng: 114.1611, lines: ['EAL'] },
  FAN: { code: 'FAN', nameTc: '粉嶺', nameSc: '粉岭', nameEn: 'Fanling', lat: 22.4921, lng: 114.1387, lines: ['EAL'] },
  SHS: { code: 'SHS', nameTc: '上水', nameSc: '上水', nameEn: 'Sheung Shui', lat: 22.5011, lng: 114.1280, lines: ['EAL'] },
  LOW: { code: 'LOW', nameTc: '羅湖', nameSc: '罗湖', nameEn: 'Lo Wu', lat: 22.5282, lng: 114.1133, lines: ['EAL'] },
  LMC: { code: 'LMC', nameTc: '落馬洲', nameSc: '落马洲', nameEn: 'Lok Ma Chau', lat: 22.5145, lng: 114.0656, lines: ['EAL'] },

  // Tuen Ma Line
  WKS: { code: 'WKS', nameTc: '烏溪沙', nameSc: '乌溪沙', nameEn: 'Wu Kai Sha', lat: 22.4290, lng: 114.2439, lines: ['TML'] },
  MOS: { code: 'MOS', nameTc: '馬鞍山', nameSc: '马鞍山', nameEn: 'Ma On Shan', lat: 22.4247, lng: 114.2316, lines: ['TML'] },
  HEO: { code: 'HEO', nameTc: '恆安', nameSc: '恒安', nameEn: 'Heng On', lat: 22.4177, lng: 114.2259, lines: ['TML'] },
  TSH: { code: 'TSH', nameTc: '大水坑', nameSc: '大水坑', nameEn: 'Tai Shui Hang', lat: 22.4088, lng: 114.2231, lines: ['TML'] },
  SHM: { code: 'SHM', nameTc: '石門', nameSc: '石门', nameEn: 'Shek Mun', lat: 22.3879, lng: 114.2084, lines: ['TML'] },
  CIO: { code: 'CIO', nameTc: '第一城', nameSc: '第一城', nameEn: 'City One', lat: 22.3827, lng: 114.2036, lines: ['TML'] },
  STW: { code: 'STW', nameTc: '沙田圍', nameSc: '沙田围', nameEn: 'Sha Tin Wai', lat: 22.3771, lng: 114.1949, lines: ['TML'] },
  CKT: { code: 'CKT', nameTc: '車公廟', nameSc: '车公庙', nameEn: 'Che Kung Temple', lat: 22.3748, lng: 114.1862, lines: ['TML'] },
  HIK: { code: 'HIK', nameTc: '顯徑', nameSc: '显径', nameEn: 'Hin Keng', lat: 22.3645, lng: 114.1715, lines: ['TML'] },
  KAT: { code: 'KAT', nameTc: '啟德', nameSc: '启德', nameEn: 'Kai Tak', lat: 22.3304, lng: 114.1995, lines: ['TML'] },
  SUW: { code: 'SUW', nameTc: '宋皇臺', nameSc: '宋皇台', nameEn: 'Sung Wong Toi', lat: 22.3260, lng: 114.1912, lines: ['TML'] },
  TKW: { code: 'TKW', nameTc: '土瓜灣', nameSc: '土瓜湾', nameEn: 'To Kwa Wan', lat: 22.3173, lng: 114.1873, lines: ['TML'] },
  ETS: { code: 'ETS', nameTc: '尖東', nameSc: '尖东', nameEn: 'East Tsim Sha Tsui', lat: 22.2955, lng: 114.1753, lines: ['TML'] },
  AUS: { code: 'AUS', nameTc: '柯士甸', nameSc: '柯士甸', nameEn: 'Austin', lat: 22.3048, lng: 114.1665, lines: ['TML'] },
  TWW: { code: 'TWW', nameTc: '荃灣西', nameSc: '荃湾西', nameEn: 'Tsuen Wan West', lat: 22.3687, lng: 114.1097, lines: ['TML'] },
  KSR: { code: 'KSR', nameTc: '錦上路', nameSc: '锦上路', nameEn: 'Kam Sheung Road', lat: 22.4348, lng: 114.0635, lines: ['TML'] },
  YUL: { code: 'YUL', nameTc: '元朗', nameSc: '元朗', nameEn: 'Yuen Long', lat: 22.4461, lng: 114.0353, lines: ['TML'] },
  LOP: { code: 'LOP', nameTc: '朗屏', nameSc: '朗屏', nameEn: 'Long Ping', lat: 22.4478, lng: 114.0252, lines: ['TML'] },
  TIS: { code: 'TIS', nameTc: '天水圍', nameSc: '天水围', nameEn: 'Tin Shui Wai', lat: 22.4481, lng: 114.0043, lines: ['TML'] },
  SIH: { code: 'SIH', nameTc: '兆康', nameSc: '兆康', nameEn: 'Siu Hong', lat: 22.4119, lng: 113.9788, lines: ['TML'] },
  TUM: { code: 'TUM', nameTc: '屯門', nameSc: '屯门', nameEn: 'Tuen Mun', lat: 22.3953, lng: 113.9731, lines: ['TML'] },
};

export const MTR_LINES: MtrLineMeta[] = [
  {
    code: 'TWL',
    nameTc: '荃灣綫',
    nameSc: '荃湾线',
    nameEn: 'Tsuen Wan Line',
    color: '#E2231A',
    upLabelTc: '往荃灣',
    upLabelEn: 'To Tsuen Wan',
    downLabelTc: '往中環',
    downLabelEn: 'To Central',
    stations: ['CEN', 'ADM', 'TST', 'JOR', 'YMT', 'MOK', 'PRE', 'SSP', 'CSW', 'LCK', 'MEF', 'LAK', 'KWF', 'KWH', 'TWH', 'TSW'],
  },
  {
    code: 'ISL',
    nameTc: '港島綫',
    nameSc: '港岛线',
    nameEn: 'Island Line',
    color: '#0071CE',
    upLabelTc: '往柴灣',
    upLabelEn: 'To Chai Wan',
    downLabelTc: '往堅尼地城',
    downLabelEn: 'To Kennedy Town',
    stations: ['KET', 'HKU', 'SYP', 'SHW', 'CEN', 'ADM', 'WAC', 'CAB', 'TIH', 'FOH', 'NOP', 'QUB', 'TAK', 'SWH', 'SKW', 'HFC', 'CHW'],
  },
  {
    code: 'KTL',
    nameTc: '觀塘綫',
    nameSc: '观塘线',
    nameEn: 'Kwun Tong Line',
    color: '#00A040',
    upLabelTc: '往調景嶺',
    upLabelEn: 'To Tiu Keng Leng',
    downLabelTc: '往黃埔',
    downLabelEn: 'To Whampoa',
    stations: ['WHA', 'HOM', 'YMT', 'MOK', 'PRE', 'SKM', 'KOT', 'LOF', 'WTS', 'DIH', 'CHH', 'KOB', 'NTK', 'KWT', 'LAT', 'YAT', 'TIK'],
  },
  {
    code: 'TKL',
    nameTc: '將軍澳綫',
    nameSc: '将军澳线',
    nameEn: 'Tseung Kwan O Line',
    color: '#7D499D',
    upLabelTc: '往寶琳 / 康城',
    upLabelEn: 'To Po Lam / LOHAS Park',
    downLabelTc: '往北角',
    downLabelEn: 'To North Point',
    stations: ['NOP', 'QUB', 'YAT', 'TIK', 'TKO', 'HAH', 'POA', 'LHP'],
    branches: [['TKO', 'LHP']],
  },
  {
    code: 'TCL',
    nameTc: '東涌綫',
    nameSc: '东涌线',
    nameEn: 'Tung Chung Line',
    color: '#F7943E',
    upLabelTc: '往東涌',
    upLabelEn: 'To Tung Chung',
    downLabelTc: '往香港',
    downLabelEn: 'To Hong Kong',
    stations: ['HOK', 'KOW', 'OLY', 'NAC', 'LAK', 'TSY', 'SUN', 'TUC'],
  },
  {
    code: 'AEL',
    nameTc: '機場快綫',
    nameSc: '机场快线',
    nameEn: 'Airport Express',
    color: '#00888A',
    upLabelTc: '往機場 / 博覽館',
    upLabelEn: 'To Airport / AsiaWorld-Expo',
    downLabelTc: '往香港',
    downLabelEn: 'To Hong Kong',
    stations: ['HOK', 'KOW', 'TSY', 'AIR', 'AWE'],
  },
  {
    code: 'EAL',
    nameTc: '東鐵綫',
    nameSc: '东铁线',
    nameEn: 'East Rail Line',
    color: '#53B7E8',
    upLabelTc: '往羅湖 / 落馬洲',
    upLabelEn: 'To Lo Wu / Lok Ma Chau',
    downLabelTc: '往金鐘',
    downLabelEn: 'To Admiralty',
    stations: ['ADM', 'EXC', 'HUH', 'MKK', 'KOT', 'TAW', 'SHT', 'FOT', 'UNI', 'TAP', 'TWO', 'FAN', 'SHS', 'LOW', 'LMC'],
    branches: [['SHS', 'LMC']],
  },
  {
    code: 'TML',
    nameTc: '屯馬綫',
    nameSc: '屯马线',
    nameEn: 'Tuen Ma Line',
    color: '#9A3B26',
    upLabelTc: '往屯門',
    upLabelEn: 'To Tuen Mun',
    downLabelTc: '往烏溪沙',
    downLabelEn: 'To Wu Kai Sha',
    stations: [
      'WKS', 'MOS', 'HEO', 'TSH', 'SHM', 'CIO', 'STW', 'CKT', 'TAW', 'HIK',
      'DIH', 'KAT', 'SUW', 'TKW', 'HOM', 'HUH', 'ETS', 'AUS', 'NAC', 'MEF',
      'TWW', 'KSR', 'YUL', 'LOP', 'TIS', 'SIH', 'TUM',
    ],
  },
  {
    code: 'SIL',
    nameTc: '南港島綫',
    nameSc: '南港岛线',
    nameEn: 'South Island Line',
    color: '#B5BD00',
    upLabelTc: '往海怡半島',
    upLabelEn: 'To South Horizons',
    downLabelTc: '往金鐘',
    downLabelEn: 'To Admiralty',
    stations: ['ADM', 'OCP', 'WCH', 'LET', 'SOH'],
  },
  {
    code: 'DRL',
    nameTc: '迪士尼綫',
    nameSc: '迪士尼线',
    nameEn: 'Disneyland Resort Line',
    color: '#F173AC',
    upLabelTc: '往迪士尼',
    upLabelEn: 'To Disneyland Resort',
    downLabelTc: '往欣澳',
    downLabelEn: 'To Sunny Bay',
    stations: ['SUN', 'DIS'],
  },
];

export const MTR_LINE_MAP = new Map(MTR_LINES.map((l) => [l.code, l]));

export function getMtrUnifiedRoutes(): UnifiedRoute[] {
  return MTR_LINES.map((line) => {
    const first = MTR_STATIONS[line.stations[0]];
    const last = MTR_STATIONS[line.stations[line.stations.length - 1]];
    return {
      id: `MTR:${line.code}`,
      mode: 'MTR',
      operator: 'MTR',
      route: line.code,
      bound: 'BOTH',
      origEn: first?.nameEn ?? line.nameEn,
      origTc: first?.nameTc ?? line.nameTc,
      origSc: first?.nameSc ?? line.nameSc,
      destEn: last?.nameEn ?? line.nameEn,
      destTc: last?.nameTc ?? line.nameTc,
      destSc: last?.nameSc ?? line.nameSc,
      color: line.color,
      description: `${line.nameTc} · ${line.nameEn}`,
    };
  });
}

export function getMtrUnifiedStops(): UnifiedStop[] {
  return Object.values(MTR_STATIONS).map((s) => ({
    id: `MTR:${s.code}`,
    stopId: s.code,
    mode: 'MTR',
    nameEn: `${s.nameEn} MTR Station`,
    nameTc: `${s.nameTc}站 (港鐵)`,
    nameSc: `${s.nameSc}站 (港铁)`,
    lat: s.lat,
    lng: s.lng,
    lines: s.lines,
    lineCode: s.lines[0],
  }));
}

// Realistic intermediate rail corridor waypoints (harbour crossings & Tsing Ma Bridge) for smooth MTR track alignment
const MTR_SEGMENT_WAYPOINTS: Record<string, [number, number][]> = {
  'HOK-KOW': [
    [22.2905, 114.1565],
    [22.2980, 114.1585],
  ],
  'KOW-TSY': [
    [22.3170, 114.1565],
    [22.3340, 114.1420],
    [22.3475, 114.1225],
  ],
  'TSY-AIR': [
    [22.3530, 114.0850], // Tsing Ma Bridge East
    [22.3488, 114.0630], // Ma Wan
    [22.3418, 114.0470], // Kap Shui Mun Bridge
    [22.3325, 114.0285], // Sunny Bay corridor
    [22.3160, 113.9950], // North Lantau Highway
    [22.3035, 113.9620], // Siu Ho Wan / Airport Bridge approach
  ],
  'TSY-SUN': [
    [22.3522, 114.0850],
    [22.3480, 114.0630],
    [22.3410, 114.0470],
  ],
  'SUN-TUC': [
    [22.3150, 113.9950],
    [22.2990, 113.9640],
  ],
  'ADM-TST': [[22.2882, 114.1690]],
  'QUB-YAT': [[22.2925, 114.2245]],
  'EXC-HUH': [[22.2920, 114.1795]],
};

export function getMtrLineGeometry(lineCode: string): [number, number][] {
  const line = MTR_LINE_MAP.get(lineCode);
  if (!line) return [];
  // Exclude spur endpoint from main continuous polyline if it branches off an intermediate station
  const branchTips = new Set((line.branches ?? []).map((b) => b[b.length - 1]));
  const mainCodes = line.stations.filter((c) => !branchTips.has(c));
  const coords: [number, number][] = [];
  for (let i = 0; i < mainCodes.length; i++) {
    const code = mainCodes[i];
    const st = MTR_STATIONS[code];
    if (!st) continue;
    if (i > 0) {
      const prevCode = mainCodes[i - 1];
      const wp = MTR_SEGMENT_WAYPOINTS[`${prevCode}-${code}`];
      if (wp) coords.push(...wp);
    }
    coords.push([st.lat, st.lng]);
  }
  return coords;
}

export function getMtrLineStops(lineCode: string): UnifiedStop[] {
  const line = MTR_LINE_MAP.get(lineCode);
  if (!line) return [];
  return line.stations
    .map((code, idx) => {
      const s = MTR_STATIONS[code];
      if (!s) return null;
      return {
        id: `MTR:${s.code}`,
        stopId: s.code,
        mode: 'MTR' as const,
        nameEn: s.nameEn,
        nameTc: s.nameTc,
        nameSc: s.nameSc,
        lat: s.lat,
        lng: s.lng,
        seq: idx + 1,
        lines: s.lines,
        lineCode,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}
