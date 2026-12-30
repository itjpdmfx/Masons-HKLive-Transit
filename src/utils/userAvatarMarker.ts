import type { Language } from '../../shared/types';

/**
 * Ground-level rotating directional compass cone + soft pulsing radar ring.
 * In 3D MapLibre mode this lies flat on the street surface (`pitchAlignment: 'map'`),
 * while the 3D human figure stands upright right at its center!
 */
export function createGroundCompassConeHtml(headingDeg: number | null, size = 104): string {
  const hasHeading = headingDeg !== null && Number.isFinite(headingDeg);
  const rot = hasHeading ? headingDeg! : 0;
  const half = size / 2;

  return `
    <div style="position:relative;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;pointer-events:none;">
      ${
        hasHeading
          ? `<div style="position:absolute;inset:0;transform:rotate(${rot}deg);transition:transform 0.2s linear;display:flex;align-items:flex-start;justify-content:center;">
              <svg width="${size}" height="${size}" viewBox="0 0 104 104">
                <defs>
                  <radialGradient id="hkHumanBeam" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stop-color="#0284c7" stop-opacity="0.82"/>
                    <stop offset="62%" stop-color="#38bdf8" stop-opacity="0.34"/>
                    <stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/>
                  </radialGradient>
                </defs>
                <path d="M52 52 L22 6 A52 52 0 0 1 82 6 Z" fill="url(#hkHumanBeam)" />
                <polygon points="52,9 45,21 59,21" fill="#0284c7" stroke="#ffffff" stroke-width="2" stroke-linejoin="round" />
              </svg>
            </div>`
          : ''
      }
      <span class="hk-pulse-ring" style="position:absolute;width:36px;height:36px;border-radius:9999px;background:#0ea5e9;opacity:0.42;"></span>
      <span style="position:relative;width:24px;height:24px;border-radius:9999px;background:rgba(14,165,233,0.22);border:2.5px solid #0284c7;box-shadow:0 0 0 3px rgba(255,255,255,0.85);"></span>
      <span style="position:absolute;width:${half * 0}px;"></span>
    </div>
  `;
}

/**
 * Friendly, high-contrast 3D-shaded standing/walking human figurine (Google Maps Pegman inspired)
 * designed to be instantly recognizable for elderly family members and children.
 * Stands vertically upright on top of the street even when the 3D map is tilted at 64°.
 */
export function create3DHumanAvatarHtml(lang: Language, isMoving = false): string {
  const label = lang === 'en' ? 'You' : lang === 'zh-CN' ? '我在这里' : '我在這裏';
  const animDuration = isMoving ? '0.75s' : '1.9s';

  return `
    <div style="position:relative;display:flex;flex-direction:column;align-items:center;pointer-events:none;user-select:none;">
      <!-- High-contrast friendly label pill -->
      <div style="
        margin-bottom:2px;
        padding:2px 8px;
        border-radius:9999px;
        background:#0f172a;
        color:#ffffff;
        font-size:10.5px;
        font-weight:900;
        letter-spacing:0.02em;
        border:2px solid #ffffff;
        box-shadow:0 4px 12px rgba(15,23,42,0.42);
        white-space:nowrap;
        line-height:1.2;
      ">${label}</div>

      <!-- Upright 3D shaded friendly human figurine -->
      <div class="hk-person-bob" style="animation-duration:${animDuration};filter:drop-shadow(0 6px 8px rgba(15,23,42,0.38));">
        <svg width="42" height="54" viewBox="0 0 42 54" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <!-- 3D spherical glossy head gradient (warm friendly amber-gold like Google Pegman) -->
            <radialGradient id="hkHead3d" cx="38%" cy="30%" r="65%">
              <stop offset="0%" stop-color="#fef08a"/>
              <stop offset="45%" stop-color="#f59e0b"/>
              <stop offset="100%" stop-color="#b45309"/>
            </radialGradient>
            <!-- 3D cylindrical torso jacket gradient (vibrant high-contrast cobalt/sky blue) -->
            <linearGradient id="hkBody3d" x1="20%" y1="0%" x2="85%" y2="100%">
              <stop offset="0%" stop-color="#38bdf8"/>
              <stop offset="48%" stop-color="#0284c7"/>
              <stop offset="100%" stop-color="#1e3a8a"/>
            </linearGradient>
            <!-- 3D legs shading -->
            <linearGradient id="hkLegs3d" x1="25%" y1="0%" x2="80%" y2="100%">
              <stop offset="0%" stop-color="#334155"/>
              <stop offset="100%" stop-color="#0f172a"/>
            </linearGradient>
          </defs>

          <!-- Crisp white outer sticker contour for effortless visibility for elderly & children -->
          <g stroke="#ffffff" stroke-width="4.4" stroke-linejoin="round" stroke-linecap="round">
            <circle cx="21" cy="11.5" r="7.2" />
            <path d="M12.2 24.5C12.2 20.6 15.8 18.8 21 18.8C26.2 18.8 29.8 20.6 29.8 24.5L31.4 31.8C31.7 33.1 30.8 34.4 29.4 34.6L27.2 34.9L26.8 48.2C26.7 49.6 25.6 50.6 24.2 50.6C22.9 50.6 21.8 49.6 21.8 48.2V38.2H20.2V48.2C20.2 49.6 19.1 50.6 17.8 50.6C16.4 50.6 15.3 49.6 15.2 48.2L14.8 34.9L12.6 34.6C11.2 34.4 10.3 33.1 10.6 31.8L12.2 24.5Z" />
          </g>

          <!-- Legs & Shoes -->
          <path d="M15.1 34.5H26.9L26.5 48.1C26.4 49.4 25.4 50.3 24.1 50.3C22.9 50.3 21.9 49.4 21.9 48.1V38.1H20.1V48.1C20.1 49.4 19.1 50.3 17.9 50.3C16.6 50.3 15.6 49.4 15.5 48.1L15.1 34.5Z" fill="url(#hkLegs3d)"/>
          <!-- Friendly Sneakers -->
          <ellipse cx="17.7" cy="49.5" rx="3.1" ry="1.9" fill="#f8fafc"/>
          <ellipse cx="24.3" cy="49.5" rx="3.1" ry="1.9" fill="#f8fafc"/>

          <!-- 3D Rounded Jacket Torso & Arms -->
          <path d="M12.3 24.6C12.3 20.8 15.9 19 21 19C26.1 19 29.7 20.8 29.7 24.6L31.2 31.6C31.5 32.8 30.6 34 29.3 34.2L27.1 34.5H14.9L12.7 34.2C11.4 34 10.5 32.8 10.8 31.6L12.3 24.6Z" fill="url(#hkBody3d)"/>
          <!-- Glossy 3D highlight on chest -->
          <path d="M15.8 22.3C17.2 21.3 19.2 20.8 21.2 20.9C19.2 22.2 17.7 24.5 17.2 28.4L14.5 29.1L15.8 22.3Z" fill="#ffffff" fill-opacity="0.28"/>

          <!-- 3D Spherical Head -->
          <circle cx="21" cy="11.5" r="7.1" fill="url(#hkHead3d)"/>
          <!-- Specular 3D shine dot on head -->
          <ellipse cx="18.3" cy="8.9" rx="2.3" ry="1.5" transform="rotate(-24 18.3 8.9)" fill="#ffffff" fill-opacity="0.62"/>
          <!-- Friendly minimal smile face -->
          <circle cx="18.8" cy="11.6" r="0.95" fill="#451a03"/>
          <circle cx="23.2" cy="11.6" r="0.95" fill="#451a03"/>
          <path d="M18.9 14.1C19.6 15.1 22.4 15.1 23.1 14.1" stroke="#451a03" stroke-width="1.2" stroke-linecap="round"/>
        </svg>
      </div>

      <!-- Grounded 3D elliptical shadow right at feet -->
      <div class="hk-person-shadow" style="
        margin-top:-5px;
        width:22px;
        height:8px;
        border-radius:9999px;
        background:radial-gradient(ellipse at center, rgba(15,23,42,0.58) 0%, rgba(15,23,42,0) 75%);
        animation-duration:${animDuration};
      "></div>
    </div>
  `;
}

/** Combined 2D Leaflet marker HTML (ground compass beam + standing 3D human figurine centered over the spot) */
export function create2DHumanWithCompassHtml(
  headingDeg: number | null,
  lang: Language,
  isMoving = false,
): string {
  return `
    <div style="position:relative;width:104px;height:104px;display:flex;align-items:center;justify-content:center;pointer-events:none;">
      ${createGroundCompassConeHtml(headingDeg, 104)}
      <div style="position:absolute;left:50%;top:50%;transform:translate(-50%, -86%);z-index:5;">
        ${create3DHumanAvatarHtml(lang, isMoving)}
      </div>
    </div>
  `;
}
