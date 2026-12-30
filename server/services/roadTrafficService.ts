import zlib from 'node:zlib';
import { XMLParser } from 'fast-xml-parser';
import proj4 from 'proj4';
import type {
  DatasetHealthItem,
  SpeedCamera,
  TrafficDetectorPoint,
  TrafficSummaryResponse,
} from '../../shared/types.js';

// Official HK1980 Grid (EPSG:2326) -> WGS84 projection definition
const HK1980_PROJ =
  '+proj=tmerc +lat_0=22.31213333333334 +lon_0=114.1785555555556 +k=1 +x_0=836694.05 +y_0=819069.8 +ellps=intl +towgs84=-162.619,-276.959,-161.764,0.067753,-2.24365,-1.15883,-1.09425 +units=m +no_defs';

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: true,
  trimValues: true,
});

interface DetectorMeta {
  id: string;
  district: string;
  roadEn: string;
  roadTc: string;
  roadSc: string;
  lat: number;
  lng: number;
  direction: string;
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

function extractKmlFromKmz(buf: Buffer): string | null {
  let offset = 0;
  while (offset < buf.length - 30) {
    const sig = buf.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;
    const method = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const fileName = buf.toString('utf8', offset + 30, offset + 30 + nameLen);
    const dataStart = offset + 30 + nameLen + extraLen;
    const compData = buf.subarray(dataStart, dataStart + compSize);
    if (fileName.toLowerCase().endsWith('.kml')) {
      if (method === 0) return compData.toString('utf8');
      if (method === 8) return zlib.inflateRawSync(compData).toString('utf8');
    }
    offset = dataStart + compSize;
  }
  return null;
}

function classifySpeed(speed: number | null): TrafficDetectorPoint['status'] {
  if (speed === null || !Number.isFinite(speed)) return 'unknown';
  if (speed >= 40) return 'smooth';
  if (speed >= 20) return 'moderate';
  return 'congested';
}

class RoadTrafficService {
  private detectorMeta = new Map<string, DetectorMeta>();
  private detectorMetaLoadedAt = 0;

  private trafficCache: TrafficSummaryResponse | null = null;
  private trafficCacheTime = 0;

  private speedCameras: SpeedCamera[] = [];
  private camerasLoadedAt = 0;

  private roadNetworkSegmentsCount = 0;
  private health = new Map<string, DatasetHealthItem>();

  constructor() {
    this.health.set('traffic', {
      id: 'traffic',
      name: 'Strategic / Major Roads Traffic',
      provider: 'TD / resource.data.one.gov.hk',
      status: 'loading',
    });
    this.health.set('cameras', {
      id: 'cameras',
      name: 'Speed Enforcement Cameras',
      provider: 'TD / td.gov.hk KMZ',
      status: 'loading',
    });
    this.health.set('road-network', {
      id: 'road-network',
      name: 'Road Network (2nd Gen / IRN)',
      provider: 'TD / data.gov.hk',
      status: 'loading',
    });
  }

  public getHealth(): DatasetHealthItem[] {
    return Array.from(this.health.values());
  }

  private async ensureDetectorMetadata() {
    if (this.detectorMeta.size > 0 && Date.now() - this.detectorMetaLoadedAt < 12 * 3600 * 1000) {
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(
        'https://static.data.gov.hk/td/traffic-data-strategic-major-roads/info/traffic_speed_volume_occ_info.csv',
        { signal: controller.signal },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      for (const line of lines.slice(1)) {
        const cols = parseCsvLine(line);
        // AID_ID_Number,District,Road_EN,Road_TC,Road_SC,Easting,Northing,Latitude,Longitude,Direction,Rotation
        const [id, district, roadEn, roadTc, roadSc, easting, northing, latStr, lngStr, direction] = cols;
        if (!id) continue;
        let lat = Number.parseFloat(latStr);
        let lng = Number.parseFloat(lngStr);
        if ((Number.isNaN(lat) || Number.isNaN(lng)) && easting && northing) {
          const [cLng, cLat] = proj4(HK1980_PROJ, 'WGS84', [Number(easting), Number(northing)]);
          lat = cLat;
          lng = cLng;
        }
        if (Number.isNaN(lat) || Number.isNaN(lng)) continue;
        this.detectorMeta.set(id, {
          id,
          district: district || 'Hong Kong',
          roadEn: roadEn || id,
          roadTc: roadTc || roadEn || id,
          roadSc: roadSc || roadTc || id,
          lat,
          lng,
          direction: direction || '',
        });
      }
      this.detectorMetaLoadedAt = Date.now();
      console.log(`[Traffic] Loaded ${this.detectorMeta.size} strategic road detector locations`);
    } finally {
      clearTimeout(timer);
    }
  }

  public async getTrafficSummary(): Promise<TrafficSummaryResponse> {
    if (this.trafficCache && Date.now() - this.trafficCacheTime < 55 * 1000) {
      return this.trafficCache;
    }

    try {
      await this.ensureDetectorMetadata();

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const [rawRes, irnRes] = await Promise.allSettled([
        fetch('https://resource.data.one.gov.hk/td/traffic-detectors/rawSpeedVol-all.xml', {
          signal: controller.signal,
        }).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`)))),
        fetch('https://resource.data.one.gov.hk/td/traffic-detectors/irnAvgSpeed-all.xml', {
          signal: controller.signal,
        }).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`)))),
      ]);
      clearTimeout(timer);

      let updatedAt = new Date().toISOString();
      const detectors: TrafficDetectorPoint[] = [];

      if (rawRes.status === 'fulfilled') {
        const parsed = xmlParser.parse(rawRes.value) as {
          raw_speed_volume_list?: {
            date?: string;
            periods?: {
              period?:
                | {
                    period_to?: string;
                    detectors?: {
                      detector?: {
                        detector_id: string;
                        direction?: string;
                        lanes?: {
                          lane?:
                            | { speed?: number; occupancy?: number; volume?: number; valid?: string }
                            | { speed?: number; occupancy?: number; volume?: number; valid?: string }[];
                        };
                      }[];
                    };
                  }
                | {
                    period_to?: string;
                    detectors?: {
                      detector?: {
                        detector_id: string;
                        direction?: string;
                        lanes?: {
                          lane?:
                            | { speed?: number; occupancy?: number; volume?: number; valid?: string }
                            | { speed?: number; occupancy?: number; volume?: number; valid?: string }[];
                        };
                      }[];
                    };
                  }[];
            };
          };
        };

        const root = parsed.raw_speed_volume_list;
        const periodsRaw = root?.periods?.period;
        const periods = Array.isArray(periodsRaw) ? periodsRaw : periodsRaw ? [periodsRaw] : [];
        const latestPeriod = periods[periods.length - 1];
        if (root?.date && latestPeriod?.period_to) {
          updatedAt = `${root.date}T${latestPeriod.period_to}+08:00`;
        }

        const detRaw = latestPeriod?.detectors?.detector;
        const detList = Array.isArray(detRaw) ? detRaw : detRaw ? [detRaw] : [];

        for (const d of detList) {
          const meta = this.detectorMeta.get(d.detector_id);
          if (!meta) continue;

          const lanesRaw = d.lanes?.lane;
          const lanes = Array.isArray(lanesRaw) ? lanesRaw : lanesRaw ? [lanesRaw] : [];
          const validLanes = lanes.filter((l) => l.valid !== 'N' && typeof l.speed === 'number');
          const avgSpeed =
            validLanes.length > 0
              ? Math.round(validLanes.reduce((sum, l) => sum + Number(l.speed ?? 0), 0) / validLanes.length)
              : null;
          const totalVol =
            lanes.length > 0 ? lanes.reduce((sum, l) => sum + Number(l.volume ?? 0), 0) : null;
          const avgOcc =
            lanes.length > 0
              ? Math.round(lanes.reduce((sum, l) => sum + Number(l.occupancy ?? 0), 0) / lanes.length)
              : null;

          detectors.push({
            id: meta.id,
            roadNameEn: meta.roadEn,
            roadNameTc: meta.roadTc,
            direction: d.direction || meta.direction,
            district: meta.district,
            lat: meta.lat,
            lng: meta.lng,
            speedKmh: avgSpeed,
            volume: totalVol,
            occupancy: avgOcc,
            status: classifySpeed(avgSpeed),
            updatedAt,
          });
        }
      }

      if (irnRes.status === 'fulfilled') {
        const matches = irnRes.value.match(/<segment>/g);
        this.roadNetworkSegmentsCount = matches?.length ?? 0;
        this.health.set('road-network', {
          id: 'road-network',
          name: 'Road Network (2nd Gen / IRN)',
          provider: 'TD / irnAvgSpeed-all.xml',
          status: 'live',
          itemCount: this.roadNetworkSegmentsCount,
          lastUpdated: new Date().toISOString(),
        });
      }

      const speeds = detectors.map((d) => d.speedKmh).filter((s): s is number => s !== null);
      const smoothCount = detectors.filter((d) => d.status === 'smooth').length;
      const moderateCount = detectors.filter((d) => d.status === 'moderate').length;
      const congestedCount = detectors.filter((d) => d.status === 'congested').length;
      const avgSpeedKmh =
        speeds.length > 0 ? Math.round(speeds.reduce((a, b) => a + b, 0) / speeds.length) : 0;

      const summary: TrafficSummaryResponse = {
        updatedAt,
        detectors,
        segments: [],
        stats: {
          totalDetectors: detectors.length,
          smoothCount,
          moderateCount,
          congestedCount,
          avgSpeedKmh,
        },
        sourceStatus: detectors.length > 0 ? 'live' : 'fallback',
      };

      this.trafficCache = summary;
      this.trafficCacheTime = Date.now();
      this.health.set('traffic', {
        id: 'traffic',
        name: 'Strategic / Major Roads Traffic',
        provider: 'TD / resource.data.one.gov.hk',
        status: detectors.length > 0 ? 'live' : 'degraded',
        itemCount: detectors.length,
        lastUpdated: new Date().toISOString(),
      });

      return summary;
    } catch (err) {
      console.error('[Traffic] Error fetching live traffic:', (err as Error).message);
      this.health.set('traffic', {
        id: 'traffic',
        name: 'Strategic / Major Roads Traffic',
        provider: 'TD / resource.data.one.gov.hk',
        status: 'degraded',
        lastUpdated: new Date().toISOString(),
      });
      return (
        this.trafficCache ?? {
          updatedAt: new Date().toISOString(),
          detectors: [],
          segments: [],
          stats: {
            totalDetectors: 0,
            smoothCount: 0,
            moderateCount: 0,
            congestedCount: 0,
            avgSpeedKmh: 0,
          },
          sourceStatus: 'fallback',
        }
      );
    }
  }

  public async getSpeedCameras(): Promise<SpeedCamera[]> {
    if (this.speedCameras.length > 0 && Date.now() - this.camerasLoadedAt < 24 * 3600 * 1000) {
      return this.speedCameras;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const res = await fetch(
        'https://www.td.gov.hk/datagovhk_td/locations-of-sec/resources/locations_of_sec.kmz',
        { signal: controller.signal },
      );
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const kml = extractKmlFromKmz(buf);
      if (!kml) throw new Error('Could not extract KML from KMZ');

      const parsed = xmlParser.parse(kml) as {
        kml?: {
          Document?: {
            Folder?: {
              Placemark?: Record<string, unknown>[];
            };
          };
        };
      };

      const rawList = parsed.kml?.Document?.Folder?.Placemark;
      const placemarks = Array.isArray(rawList) ? rawList : rawList ? [rawList] : [];
      const cameras: SpeedCamera[] = [];

      for (let i = 0; i < placemarks.length; i++) {
        const pm = placemarks[i] as {
          '@_id'?: string;
          ExtendedData?: {
            SchemaData?: {
              SimpleData?: { '@_name': string; '#text'?: string | number }[];
            };
          };
          Point?: { coordinates?: string };
        };
        const fields = new Map<string, string>();
        const sdata = pm.ExtendedData?.SchemaData?.SimpleData;
        const arr = Array.isArray(sdata) ? sdata : sdata ? [sdata] : [];
        for (const item of arr) {
          fields.set(item['@_name'], String(item['#text'] ?? '').trim());
        }

        let lat = Number.NaN;
        let lng = Number.NaN;
        const coordText = pm.Point?.coordinates;
        if (typeof coordText === 'string' && coordText.includes(',')) {
          const [lngStr, latStr] = coordText.trim().split(',');
          lng = Number.parseFloat(lngStr);
          lat = Number.parseFloat(latStr);
        }

        if ((Number.isNaN(lat) || Number.isNaN(lng)) && fields.has('X_COOR') && fields.has('Y_COOR')) {
          const x = Number(fields.get('X_COOR'));
          const y = Number(fields.get('Y_COOR'));
          if (Number.isFinite(x) && Number.isFinite(y)) {
            const [cLng, cLat] = proj4(HK1980_PROJ, 'WGS84', [x, y]);
            lat = cLat;
            lng = cLng;
          }
        }

        if (Number.isNaN(lat) || Number.isNaN(lng)) continue;

        const descEn = fields.get('SITE_DESC_ENG') || `Speed Camera #${i + 1}`;
        const descTc = fields.get('SITE_DESC_CHI') || descEn;
        const remarks = fields.get('REMARKS') || '';
        const dirMatchEn = descEn.match(/\(([^)]+BOUND[^)]*)\)/i);
        const dirMatchTc = descTc.match(/（([^）]+)）/);

        cameras.push({
          id: fields.get('SEC_ID') || pm['@_id'] || `SEC-${i + 1}`,
          locationEn: descEn,
          locationTc: descTc,
          directionEn: dirMatchEn?.[1] ?? 'Monitored Direction',
          directionTc: dirMatchTc?.[1] ?? '監測方向',
          speedLimit: remarks || '50-80 km/h',
          district: 'Hong Kong',
          lat,
          lng,
        });
      }

      this.speedCameras = cameras;
      this.camerasLoadedAt = Date.now();
      this.health.set('cameras', {
        id: 'cameras',
        name: 'Speed Enforcement Cameras',
        provider: 'TD / locations_of_sec.kmz',
        status: 'live',
        itemCount: cameras.length,
        lastUpdated: new Date().toISOString(),
      });
      console.log(`[Traffic] Parsed ${cameras.length} Speed Enforcement Cameras from HKTD KMZ`);
      return cameras;
    } catch (err) {
      console.error('[Traffic] Speed cameras fetch failed:', (err as Error).message);
      this.health.set('cameras', {
        id: 'cameras',
        name: 'Speed Enforcement Cameras',
        provider: 'TD / locations_of_sec.kmz',
        status: 'degraded',
        lastUpdated: new Date().toISOString(),
      });
      return this.speedCameras;
    }
  }
}

export const roadTrafficService = new RoadTrafficService();
