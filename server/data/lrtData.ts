import type { UnifiedRoute, UnifiedStop } from '../../shared/types.js';

export interface LrtStopMeta {
  stopId: string;
  code: string;
  nameTc: string;
  nameSc: string;
  nameEn: string;
  lat: number;
  lng: number;
}

// All 68 official Hong Kong MTR Light Rail stops with accurate WGS84 coordinates
export const LRT_STOPS: Record<string, LrtStopMeta> = {
  '1': { stopId: '1', code: 'TMF', nameTc: '屯門碼頭', nameSc: '屯门码头', nameEn: 'Tuen Mun Ferry Pier', lat: 22.3731, lng: 113.9665 },
  '10': { stopId: '10', code: 'MLG', nameTc: '美樂', nameSc: '美乐', nameEn: 'Melody Garden', lat: 22.3749, lng: 113.9612 },
  '15': { stopId: '15', code: 'BTF', nameTc: '蝴蝶', nameSc: '蝴蝶', nameEn: 'Butterfly', lat: 22.3782, lng: 113.9616 },
  '20': { stopId: '20', code: 'LRD', nameTc: '輕鐵車廠', nameSc: '轻铁车厂', nameEn: 'Light Rail Depot', lat: 22.3818, lng: 113.9635 },
  '30': { stopId: '30', code: 'LUM', nameTc: '龍門', nameSc: '龙门', nameEn: 'Lung Mun', lat: 22.3853, lng: 113.9652 },
  '40': { stopId: '40', code: 'TST', nameTc: '青山村', nameSc: '青山村', nameEn: 'Tsing Shan Tsuen', lat: 22.3905, lng: 113.9672 },
  '50': { stopId: '50', code: 'TSW', nameTc: '青雲', nameSc: '青云', nameEn: 'Tsing Wun', lat: 22.3941, lng: 113.9679 },
  '60': { stopId: '60', code: 'KIO', nameTc: '建安', nameSc: '建安', nameEn: 'Kin On', lat: 22.3951, lng: 113.9693 },
  '70': { stopId: '70', code: 'HOT', nameTc: '河田', nameSc: '河田', nameEn: 'Ho Tin', lat: 22.3976, lng: 113.9731 },
  '75': { stopId: '75', code: 'CYB', nameTc: '蔡意橋', nameSc: '蔡意桥', nameEn: 'Choy Yee Bridge', lat: 22.4005, lng: 113.9746 },
  '80': { stopId: '80', code: 'AFF', nameTc: '澤豐', nameSc: '泽丰', nameEn: 'Affluence', lat: 22.4048, lng: 113.9765 },
  '90': { stopId: '90', code: 'TMH', nameTc: '屯門醫院', nameSc: '屯门医院', nameEn: 'Tuen Mun Hospital', lat: 22.4083, lng: 113.9774 },
  '100': { stopId: '100', code: 'SHL', nameTc: '兆康', nameSc: '兆康', nameEn: 'Siu Hong', lat: 22.4119, lng: 113.9788 },
  '110': { stopId: '110', code: 'KEL', nameTc: '麒麟', nameSc: '麒麟', nameEn: 'Kei Lun', lat: 22.4113, lng: 113.9762 },
  '120': { stopId: '120', code: 'CHC', nameTc: '青松', nameSc: '青松', nameEn: 'Ching Chung', lat: 22.4079, lng: 113.9732 },
  '130': { stopId: '130', code: 'KIS', nameTc: '建生', nameSc: '建生', nameEn: 'Kin Sang', lat: 22.4063, lng: 113.9693 },
  '140': { stopId: '140', code: 'TNK', nameTc: '田景', nameSc: '田景', nameEn: 'Tin King', lat: 22.4075, lng: 113.9663 },
  '150': { stopId: '150', code: 'LEK', nameTc: '良景', nameSc: '良景', nameEn: 'Leung King', lat: 22.4068, lng: 113.9636 },
  '160': { stopId: '160', code: 'SAW', nameTc: '新圍', nameSc: '新围', nameEn: 'San Wai', lat: 22.4046, lng: 113.9631 },
  '170': { stopId: '170', code: 'SHP', nameTc: '石排', nameSc: '石排', nameEn: 'Shek Pai', lat: 22.4017, lng: 113.9647 },
  '180': { stopId: '180', code: 'SKN', nameTc: '山景(北)', nameSc: '山景(北)', nameEn: 'Shan King (North)', lat: 22.3991, lng: 113.9667 },
  '190': { stopId: '190', code: 'SKS', nameTc: '山景(南)', nameSc: '山景(南)', nameEn: 'Shan King (South)', lat: 22.3965, lng: 113.9665 },
  '200': { stopId: '200', code: 'MIK', nameTc: '鳴琴', nameSc: '鸣琴', nameEn: 'Ming Kum', lat: 22.3974, lng: 113.9675 },
  '212': { stopId: '212', code: 'THN', nameTc: '大興(北)', nameSc: '大兴(北)', nameEn: 'Tai Hing (North)', lat: 22.4048, lng: 113.9685 },
  '220': { stopId: '220', code: 'THS', nameTc: '大興(南)', nameSc: '大兴(南)', nameEn: 'Tai Hing (South)', lat: 22.4032, lng: 113.9710 },
  '230': { stopId: '230', code: 'NGW', nameTc: '銀圍', nameSc: '银围', nameEn: 'Ngan Wai', lat: 22.4027, lng: 113.9735 },
  '240': { stopId: '240', code: 'SIH', nameTc: '兆禧', nameSc: '兆禧', nameEn: 'Siu Hei', lat: 22.3749, lng: 113.9673 },
  '250': { stopId: '250', code: 'HWR', nameTc: '海皇路', nameSc: '海皇路', nameEn: 'Hoi Wong Road', lat: 22.3790, lng: 113.9708 },
  '260': { stopId: '260', code: 'GVG', nameTc: '豐景園', nameSc: '丰景园', nameEn: 'Goodview Garden', lat: 22.3834, lng: 113.9728 },
  '265': { stopId: '265', code: 'SIL', nameTc: '兆麟', nameSc: '兆麟', nameEn: 'Siu Lun', lat: 22.3845, lng: 113.9746 },
  '270': { stopId: '270', code: 'ONT', nameTc: '安定', nameSc: '安定', nameEn: 'On Ting', lat: 22.3886, lng: 113.9756 },
  '275': { stopId: '275', code: 'YAO', nameTc: '友愛', nameSc: '友爱', nameEn: 'Yau Oi', lat: 22.3866, lng: 113.9736 },
  '280': { stopId: '280', code: 'TOC', nameTc: '市中心', nameSc: '市中心', nameEn: 'Town Centre', lat: 22.3917, lng: 113.9751 },
  '295': { stopId: '295', code: 'TML', nameTc: '屯門', nameSc: '屯门', nameEn: 'Tuen Mun', lat: 22.3951, lng: 113.9731 },
  '300': { stopId: '300', code: 'PUT', nameTc: '杯渡', nameSc: '杯渡', nameEn: 'Pui To', lat: 22.3953, lng: 113.9765 },
  '310': { stopId: '310', code: 'HFT', nameTc: '何福堂', nameSc: '何福堂', nameEn: 'Hoh Fuk Tong', lat: 22.3972, lng: 113.9772 },
  '320': { stopId: '320', code: 'SAH', nameTc: '新墟', nameSc: '新墟', nameEn: 'San Hui', lat: 22.4005, lng: 113.9781 },
  '330': { stopId: '330', code: 'PRV', nameTc: '景峰', nameSc: '景峰', nameEn: 'Prime View', lat: 22.4039, lng: 113.9794 },
  '340': { stopId: '340', code: 'FUT', nameTc: '鳳地', nameSc: '凤地', nameEn: 'Fung Tei', lat: 22.4069, lng: 113.9789 },
  '350': { stopId: '350', code: 'LAT', nameTc: '藍地', nameSc: '蓝地', nameEn: 'Lam Tei', lat: 22.4199, lng: 113.9822 },
  '360': { stopId: '360', code: 'NAW', nameTc: '泥圍', nameSc: '泥围', nameEn: 'Nai Wai', lat: 22.4237, lng: 113.9866 },
  '370': { stopId: '370', code: 'CUT', nameTc: '鍾屋村', nameSc: '钟屋村', nameEn: 'Chung Uk Tsuen', lat: 22.4295, lng: 113.9922 },
  '380': { stopId: '380', code: 'HSK', nameTc: '洪水橋', nameSc: '洪水桥', nameEn: 'Hung Shui Kiu', lat: 22.4337, lng: 113.9977 },
  '390': { stopId: '390', code: 'TFT', nameTc: '塘坊村', nameSc: '塘坊村', nameEn: 'Tong Fong Tsuen', lat: 22.4404, lng: 114.0072 },
  '400': { stopId: '400', code: 'PIS', nameTc: '屏山', nameSc: '屏山', nameEn: 'Ping Shan', lat: 22.4426, lng: 114.0114 },
  '425': { stopId: '425', code: 'HMT', nameTc: '坑尾村', nameSc: '坑尾村', nameEn: 'Hang Mei Tsuen', lat: 22.4445, lng: 114.0067 },
  '430': { stopId: '430', code: 'TSW', nameTc: '天水圍', nameSc: '天水围', nameEn: 'Tin Shui Wai', lat: 22.4481, lng: 114.0043 },
  '435': { stopId: '435', code: 'TIT', nameTc: '天慈', nameSc: '天慈', nameEn: 'Tin Tsz', lat: 22.4530, lng: 114.0066 },
  '445': { stopId: '445', code: 'TIY', nameTc: '天耀', nameSc: '天耀', nameEn: 'Tin Yiu', lat: 22.4501, lng: 114.0031 },
  '448': { stopId: '448', code: 'LOW', nameTc: '樂湖', nameSc: '乐湖', nameEn: 'Locwood', lat: 22.4542, lng: 114.0014 },
  '450': { stopId: '450', code: 'TIW', nameTc: '天湖', nameSc: '天湖', nameEn: 'Tin Wu', lat: 22.4545, lng: 114.0047 },
  '455': { stopId: '455', code: 'GIN', nameTc: '銀座', nameSc: '银座', nameEn: 'Ginza', lat: 22.4573, lng: 114.0049 },
  '460': { stopId: '460', code: 'TIS', nameTc: '天瑞', nameSc: '天瑞', nameEn: 'Tin Shui', lat: 22.4567, lng: 113.9985 },
  '468': { stopId: '468', code: 'CHF', nameTc: '頌富', nameSc: '颂富', nameEn: 'Chung Fu', lat: 22.4616, lng: 113.9968 },
  '480': { stopId: '480', code: 'TIF', nameTc: '天富', nameSc: '天富', nameEn: 'Tin Fu', lat: 22.4642, lng: 113.9977 },
  '490': { stopId: '490', code: 'CHW', nameTc: '翠湖', nameSc: '翠湖', nameEn: 'Chestwood', lat: 22.4606, lng: 113.9999 },
  '500': { stopId: '500', code: 'TWI', nameTc: '天榮', nameSc: '天荣', nameEn: 'Tin Wing', lat: 22.4608, lng: 114.0023 },
  '510': { stopId: '510', code: 'TIU', nameTc: '天悅', nameSc: '天悦', nameEn: 'Tin Yuet', lat: 22.4643, lng: 114.0017 },
  '520': { stopId: '520', code: 'TNS', nameTc: '天秀', nameSc: '天秀', nameEn: 'Tin Sau', lat: 22.4666, lng: 114.0038 },
  '530': { stopId: '530', code: 'WLP', nameTc: '濕地公園', nameSc: '湿地公园', nameEn: 'Wetland Park', lat: 22.4694, lng: 114.0026 },
  '540': { stopId: '540', code: 'TIH', nameTc: '天恆', nameSc: '天恒', nameEn: 'Tin Heng', lat: 22.4692, lng: 114.0005 },
  '550': { stopId: '550', code: 'TYA', nameTc: '天逸', nameSc: '天逸', nameEn: 'Tin Yat', lat: 22.4667, lng: 113.9985 },
  '560': { stopId: '560', code: 'SPW', nameTc: '水邊圍', nameSc: '水边围', nameEn: 'Shui Pin Wai', lat: 22.4446, lng: 114.0200 },
  '570': { stopId: '570', code: 'FNR', nameTc: '豐年路', nameSc: '丰年路', nameEn: 'Fung Nin Road', lat: 22.4445, lng: 114.0241 },
  '580': { stopId: '580', code: 'HLR', nameTc: '康樂路', nameSc: '康乐路', nameEn: 'Hong Lok Road', lat: 22.4445, lng: 114.0268 },
  '590': { stopId: '590', code: 'TTR', nameTc: '大棠路', nameSc: '大棠路', nameEn: 'Tai Tong Road', lat: 22.4444, lng: 114.0292 },
  '600': { stopId: '600', code: 'YUL', nameTc: '元朗', nameSc: '元朗', nameEn: 'Yuen Long', lat: 22.4446, lng: 114.0345 },
  '920': { stopId: '920', code: 'SAS', nameTc: '三聖', nameSc: '三圣', nameEn: 'Sam Shing', lat: 22.3826, lng: 113.9772 },
};

export interface LrtRouteSeq {
  route: string;
  direction: string; // '1' or '2'
  stopIds: string[];
}

export const LRT_FALLBACK_ROUTES: LrtRouteSeq[] = [
  { route: '505', direction: '1', stopIds: ['920', '265', '270', '280', '295', '60', '190', '180', '170', '160', '150', '140', '130', '120', '110', '100'] },
  { route: '505', direction: '2', stopIds: ['100', '110', '120', '130', '140', '150', '160', '170', '200', '60', '295', '280', '270', '265', '920'] },
  { route: '507', direction: '1', stopIds: ['1', '240', '250', '260', '265', '270', '280', '295', '70', '75', '230', '220', '212', '160', '150', '140'] },
  { route: '507', direction: '2', stopIds: ['140', '150', '160', '212', '220', '230', '75', '70', '295', '280', '270', '265', '260', '250', '240', '1'] },
  { route: '610', direction: '1', stopIds: ['1', '10', '15', '20', '30', '40', '50', '200', '170', '212', '220', '230', '80', '90', '100', '350', '360', '370', '380', '390', '400', '560', '570', '580', '590', '600'] },
  { route: '614', direction: '1', stopIds: ['1', '240', '250', '260', '265', '270', '280', '300', '310', '320', '330', '340', '100', '350', '360', '370', '380', '390', '400', '560', '570', '580', '590', '600'] },
  { route: '615', direction: '1', stopIds: ['1', '10', '15', '20', '30', '40', '50', '200', '170', '160', '150', '140', '130', '120', '110', '100', '350', '360', '370', '380', '390', '400', '560', '570', '580', '590', '600'] },
  { route: '705', direction: '1', stopIds: ['430', '435', '450', '455', '500', '510', '520', '530', '540', '550', '480', '468', '460', '448', '445', '430'] },
  { route: '706', direction: '1', stopIds: ['430', '445', '448', '460', '468', '480', '550', '540', '530', '520', '510', '500', '455', '450', '435', '430'] },
  { route: '751', direction: '1', stopIds: ['275', '270', '280', '295', '70', '75', '80', '90', '100', '350', '360', '370', '380', '425', '430', '435', '450', '455', '500', '490', '468', '480', '550'] },
  { route: '761P', direction: '1', stopIds: ['550', '480', '468', '460', '448', '445', '425', '390', '400', '560', '570', '580', '590', '600'] },
];

export function buildLrtUnifiedRoutes(sequences: LrtRouteSeq[]): UnifiedRoute[] {
  return sequences
    .filter((s) => s.stopIds.length >= 2)
    .map((s) => {
      const first = LRT_STOPS[s.stopIds[0]];
      const last = LRT_STOPS[s.stopIds[s.stopIds.length - 1]];
      return {
        id: `LRT:${s.route}:${s.direction}`,
        mode: 'LRT',
        operator: 'LRT',
        route: s.route,
        bound: s.direction,
        origEn: first?.nameEn ?? `Stop ${s.stopIds[0]}`,
        origTc: first?.nameTc ?? `輕鐵站 ${s.stopIds[0]}`,
        origSc: first?.nameSc ?? `轻铁站 ${s.stopIds[0]}`,
        destEn: last?.nameEn ?? `Stop ${s.stopIds[s.stopIds.length - 1]}`,
        destTc: last?.nameTc ?? `輕鐵站 ${s.stopIds[s.stopIds.length - 1]}`,
        destSc: last?.nameSc ?? `轻铁站 ${s.stopIds[s.stopIds.length - 1]}`,
        color: '#D3A809',
        description: `輕鐵 ${s.route} 綫`,
      };
    });
}

export function getLrtUnifiedStops(sequences: LrtRouteSeq[]): UnifiedStop[] {
  const stopLines = new Map<string, Set<string>>();
  for (const seq of sequences) {
    for (const sid of seq.stopIds) {
      if (!stopLines.has(sid)) stopLines.set(sid, new Set());
      stopLines.get(sid)!.add(seq.route);
    }
  }
  return Object.values(LRT_STOPS).map((s) => ({
    id: `LRT:${s.stopId}`,
    stopId: s.stopId,
    mode: 'LRT',
    nameEn: `${s.nameEn} Light Rail Stop`,
    nameTc: `${s.nameTc} (輕鐵)`,
    nameSc: `${s.nameSc} (轻铁)`,
    lat: s.lat,
    lng: s.lng,
    lines: Array.from(stopLines.get(s.stopId) ?? []),
  }));
}
