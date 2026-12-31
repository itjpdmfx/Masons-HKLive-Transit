import type { TransportMode } from '../../shared/types';

/**
 * Kid- & family-friendly colorful side-profile miniature vehicle SVGs (viewBox 0 0 28 16)
 * so children and elderly users can immediately distinguish MTR trains, Light Rail trams,
 * double-decker KMB/Citybus buses, green-and-cream minibuses, and harbour ferries at a glance.
 *
 * Default orientation faces RIGHT (▶); pass `facingLeft = true` to flip horizontally (◀).
 */
export function createVehicleSideSvg(
  mode: TransportMode,
  accentColor?: string,
  facingLeft = false,
  width = 22,
  height = 13,
): string {
  const flip = facingLeft ? 'transform:scaleX(-1);' : '';
  const style = `display:inline-block;vertical-align:middle;flex-shrink:0;${flip}`;

  if (mode === 'MTR') {
    const stripe = accentColor || '#E2231A';
    return `<svg width="${width}" height="${height}" viewBox="0 0 28 16" fill="none" xmlns="http://www.w3.org/2000/svg" style="${style}">
      <!-- Rail track -->
      <line x1="1" y1="14.8" x2="27" y2="14.8" stroke="#94a3b8" stroke-width="1.2" stroke-linecap="round"/>
      <!-- Bogie wheels -->
      <circle cx="6.5" cy="13.4" r="1.5" fill="#334155" stroke="#cbd5e1" stroke-width="0.7"/>
      <circle cx="10.2" cy="13.4" r="1.5" fill="#334155" stroke="#cbd5e1" stroke-width="0.7"/>
      <circle cx="18.2" cy="13.4" r="1.5" fill="#334155" stroke="#cbd5e1" stroke-width="0.7"/>
      <circle cx="21.8" cy="13.4" r="1.5" fill="#334155" stroke="#cbd5e1" stroke-width="0.7"/>
      <!-- Streamlined silver metro carriage + aerodynamic bullet nose -->
      <path d="M2 4.2C2 3 3 2 4.2 2H19.8C21.6 2 23.3 2.9 24.4 4.4L26.4 7.3C27 8.1 27 9.2 26.6 10.1L25.8 11.6C25.5 12.1 25 12.4 24.4 12.4H3.5C2.7 12.4 2 11.7 2 10.9V4.2Z" fill="#f8fafc" stroke="#cbd5e1" stroke-width="0.8"/>
      <!-- Iconic MTR line-colour livery belt -->
      <path d="M2.2 8.7H26.6L26.1 10.8H2.2V8.7Z" fill="${stripe}"/>
      <path d="M3.2 2.4H20.4L21.5 3.4H3.2V2.4Z" fill="${stripe}"/>
      <!-- Passenger windows + sloped driver cab windshield -->
      <rect x="4" y="4.3" width="3.6" height="3.3" rx="0.8" fill="#0ea5e9" stroke="#0f172a" stroke-width="0.5"/>
      <rect x="9" y="4.3" width="3.6" height="3.3" rx="0.8" fill="#0ea5e9" stroke="#0f172a" stroke-width="0.5"/>
      <rect x="14" y="4.3" width="3.6" height="3.3" rx="0.8" fill="#0ea5e9" stroke="#0f172a" stroke-width="0.5"/>
      <path d="M19.2 4.3H22.6L24.8 7.6H19.2V4.3Z" fill="#38bdf8" stroke="#0f172a" stroke-width="0.5" stroke-linejoin="round"/>
      <!-- Glowing front headlight -->
      <circle cx="25.6" cy="9.8" r="1.05" fill="#fde047"/>
    </svg>`;
  }

  if (mode === 'LRT') {
    const stripe = accentColor || '#eab308';
    return `<svg width="${width}" height="${height}" viewBox="0 0 28 16" fill="none" xmlns="http://www.w3.org/2000/svg" style="${style}">
      <!-- Rail track -->
      <line x1="1.5" y1="14.8" x2="26.5" y2="14.8" stroke="#94a3b8" stroke-width="1.2" stroke-linecap="round"/>
      <!-- Overhead pantograph collector -->
      <path d="M11 3.2L14 0.9L17 3.2" stroke="#facc15" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/>
      <line x1="11.5" y1="0.9" x2="16.5" y2="0.9" stroke="#facc15" stroke-width="1.1" stroke-linecap="round"/>
      <!-- Wheels -->
      <circle cx="7.5" cy="13.5" r="1.5" fill="#334155" stroke="#e2e8f0" stroke-width="0.7"/>
      <circle cx="20.5" cy="13.5" r="1.5" fill="#334155" stroke="#e2e8f0" stroke-width="0.7"/>
      <!-- Light Rail tram body -->
      <path d="M3 4.6C3 3.7 3.7 3 4.6 3H22.6C23.6 3 24.5 3.6 24.9 4.5L26 7.4V11.2C26 11.9 25.4 12.5 24.7 12.5H4.3C3.6 12.5 3 11.9 3 11.2V4.6Z" fill="#f8fafc" stroke="#cbd5e1" stroke-width="0.7"/>
      <!-- Golden-yellow LRT band -->
      <rect x="3.2" y="9" width="22.5" height="2.6" fill="${stripe}"/>
      <!-- Panoramic tram windows -->
      <rect x="4.8" y="4.5" width="4.2" height="3.6" rx="0.7" fill="#38bdf8" stroke="#0f172a" stroke-width="0.5"/>
      <rect x="10.4" y="4.5" width="4.2" height="3.6" rx="0.7" fill="#38bdf8" stroke="#0f172a" stroke-width="0.5"/>
      <rect x="16" y="4.5" width="3.8" height="3.6" rx="0.7" fill="#38bdf8" stroke="#0f172a" stroke-width="0.5"/>
      <path d="M21 4.5H23.7L24.9 8.1H21V4.5Z" fill="#7dd3fc" stroke="#0f172a" stroke-width="0.5"/>
      <circle cx="25.1" cy="10.3" r="0.95" fill="#fde047"/>
    </svg>`;
  }

  if (mode === 'GMB') {
    return `<svg width="${width}" height="${height}" viewBox="0 0 28 16" fill="none" xmlns="http://www.w3.org/2000/svg" style="${style}">
      <!-- Classic HK 19-seat Green & Cream Minibus -->
      <path d="M3 5.2C3 3.9 4.1 2.8 5.4 2.8H20.8C22.2 2.8 23.4 3.6 24 4.9L25.6 8.2V11.6C25.6 12.3 25 12.8 24.3 12.8H4.2C3.5 12.8 3 12.3 3 11.6V5.2Z" fill="#fef3c7" stroke="#fde68a" stroke-width="0.6"/>
      <!-- Emerald green lower skirt + roof stripe -->
      <path d="M3.1 8.4H25.5V11.8C25.5 12.3 25.1 12.7 24.5 12.7H4C3.5 12.7 3.1 12.3 3.1 11.8V8.4Z" fill="#10b981"/>
      <rect x="4.5" y="2.8" width="17" height="1.2" rx="0.5" fill="#059669"/>
      <!-- Windows -->
      <rect x="4.8" y="4.6" width="4" height="3" rx="0.6" fill="#38bdf8" stroke="#0f172a" stroke-width="0.5"/>
      <rect x="10" y="4.6" width="4" height="3" rx="0.6" fill="#38bdf8" stroke="#0f172a" stroke-width="0.5"/>
      <rect x="15.2" y="4.6" width="3.8" height="3" rx="0.6" fill="#38bdf8" stroke="#0f172a" stroke-width="0.5"/>
      <path d="M20.2 4.6H22.7L24.3 7.6H20.2V4.6Z" fill="#7dd3fc" stroke="#0f172a" stroke-width="0.5"/>
      <!-- Wheels -->
      <circle cx="8" cy="13" r="2.1" fill="#0f172a" stroke="#e2e8f0" stroke-width="0.8"/>
      <circle cx="8" cy="13" r="0.8" fill="#cbd5e1"/>
      <circle cx="20.2" cy="13" r="2.1" fill="#0f172a" stroke="#e2e8f0" stroke-width="0.8"/>
      <circle cx="20.2" cy="13" r="0.8" fill="#cbd5e1"/>
      <circle cx="24.8" cy="10.2" r="0.9" fill="#fde047"/>
    </svg>`;
  }

  if (mode === 'FERRY') {
    const hull = accentColor || '#0284c7';
    return `<svg width="${width}" height="${height}" viewBox="0 0 28 16" fill="none" xmlns="http://www.w3.org/2000/svg" style="${style}">
      <!-- Upper cabin & funnel -->
      <rect x="10" y="1.6" width="3" height="2.4" rx="0.6" fill="${hull}"/>
      <path d="M5.5 4H20.5L22.2 8.4H4.5L5.5 4Z" fill="#f8fafc" stroke="#cbd5e1" stroke-width="0.6"/>
      <rect x="7" y="5.1" width="2.8" height="2" rx="0.4" fill="#38bdf8"/>
      <rect x="11" y="5.1" width="2.8" height="2" rx="0.4" fill="#38bdf8"/>
      <rect x="15" y="5.1" width="2.8" height="2" rx="0.4" fill="#38bdf8"/>
      <!-- Boat hull -->
      <path d="M2.2 8.4H26L23.6 12.6H4.2L2.2 8.4Z" fill="${hull}" stroke="#e0f2fe" stroke-width="0.6" stroke-linejoin="round"/>
      <!-- Harbour wave -->
      <path d="M1.5 14.3C3.5 13.3 5.5 15.1 7.5 14.1C9.5 13.1 11.5 15.1 13.5 14.1C15.5 13.1 17.5 15.1 19.5 14.1C21.5 13.1 23.5 15.1 26.5 14.1" stroke="#38bdf8" stroke-width="1.2" stroke-linecap="round"/>
    </svg>`;
  }

  // Default: Iconic Hong Kong Double-Decker Bus (KMB Red / Citybus Yellow)
  const body = mode === 'CTB' ? '#facc15' : accentColor || '#ef4444';
  const roofAccent = mode === 'CTB' ? '#eab308' : '#dc2626';
  return `<svg width="${width}" height="${height}" viewBox="0 0 28 16" fill="none" xmlns="http://www.w3.org/2000/svg" style="${style}">
    <!-- Double-decker body -->
    <path d="M2.4 3C2.4 2 3.2 1.2 4.2 1.2H22.8C24.1 1.2 25.1 2.1 25.4 3.4L26.2 7.4V11.6C26.2 12.3 25.6 12.8 24.9 12.8H3.6C2.9 12.8 2.4 12.3 2.4 11.6V3Z" fill="${body}" stroke="#ffffff" stroke-opacity="0.65" stroke-width="0.6"/>
    <rect x="3" y="1.3" width="20.2" height="1" rx="0.5" fill="${roofAccent}"/>
    <!-- Upper deck windows -->
    <rect x="4" y="2.6" width="3.6" height="2.6" rx="0.5" fill="#38bdf8" stroke="#0f172a" stroke-width="0.45"/>
    <rect x="8.6" y="2.6" width="3.6" height="2.6" rx="0.5" fill="#38bdf8" stroke="#0f172a" stroke-width="0.45"/>
    <rect x="13.2" y="2.6" width="3.6" height="2.6" rx="0.5" fill="#38bdf8" stroke="#0f172a" stroke-width="0.45"/>
    <rect x="17.8" y="2.6" width="3.4" height="2.6" rx="0.5" fill="#38bdf8" stroke="#0f172a" stroke-width="0.45"/>
    <path d="M22.1 2.6H24.1L24.8 5.2H22.1V2.6Z" fill="#7dd3fc" stroke="#0f172a" stroke-width="0.45"/>
    <!-- Lower deck windows + driver windshield -->
    <rect x="4" y="6.8" width="4.4" height="2.8" rx="0.5" fill="#0ea5e9" stroke="#0f172a" stroke-width="0.45"/>
    <rect x="9.6" y="6.8" width="4.4" height="2.8" rx="0.5" fill="#0ea5e9" stroke="#0f172a" stroke-width="0.45"/>
    <rect x="15.2" y="6.8" width="4.2" height="2.8" rx="0.5" fill="#0ea5e9" stroke="#0f172a" stroke-width="0.45"/>
    <path d="M20.6 6.8H24.9L25.4 9.8H20.6V6.8Z" fill="#7dd3fc" stroke="#0f172a" stroke-width="0.45"/>
    <!-- Wheels -->
    <circle cx="7.6" cy="13.1" r="2.1" fill="#0f172a" stroke="#f8fafc" stroke-width="0.8"/>
    <circle cx="7.6" cy="13.1" r="0.8" fill="#cbd5e1"/>
    <circle cx="20.4" cy="13.1" r="2.1" fill="#0f172a" stroke="#f8fafc" stroke-width="0.8"/>
    <circle cx="20.4" cy="13.1" r="0.8" fill="#cbd5e1"/>
    <!-- Front headlight -->
    <circle cx="25.3" cy="11.1" r="0.9" fill="#fde047"/>
  </svg>`;
}

export function VehicleSideIcon({
  mode,
  accentColor,
  facingLeft = false,
  width = 20,
  height = 12,
}: {
  mode: TransportMode;
  accentColor?: string;
  facingLeft?: boolean;
  width?: number;
  height?: number;
}) {
  return (
    <span
      className="inline-flex items-center justify-center shrink-0"
      dangerouslySetInnerHTML={{
        __html: createVehicleSideSvg(mode, accentColor, facingLeft, width, height),
      }}
    />
  );
}
