---
name: Gestión de Accesos
colors:
  surface: '#f7f9fb'
  surface-dim: '#d8dadc'
  surface-bright: '#f7f9fb'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f2f4f6'
  surface-container: '#eceef0'
  surface-container-high: '#e6e8ea'
  surface-container-highest: '#e0e3e5'
  on-surface: '#191c1e'
  on-surface-variant: '#434655'
  inverse-surface: '#2d3133'
  inverse-on-surface: '#eff1f3'
  outline: '#737686'
  outline-variant: '#c3c6d7'
  surface-tint: '#0053db'
  primary: '#004ac6'
  on-primary: '#ffffff'
  primary-container: '#2563eb'
  on-primary-container: '#eeefff'
  inverse-primary: '#b4c5ff'
  secondary: '#565e74'
  on-secondary: '#ffffff'
  secondary-container: '#dae2fd'
  on-secondary-container: '#5c647a'
  tertiary: '#46566c'
  on-tertiary: '#ffffff'
  tertiary-container: '#5e6e85'
  on-tertiary-container: '#e9f0ff'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#dbe1ff'
  primary-fixed-dim: '#b4c5ff'
  on-primary-fixed: '#00174b'
  on-primary-fixed-variant: '#003ea8'
  secondary-fixed: '#dae2fd'
  secondary-fixed-dim: '#bec6e0'
  on-secondary-fixed: '#131b2e'
  on-secondary-fixed-variant: '#3f465c'
  tertiary-fixed: '#d3e4fe'
  tertiary-fixed-dim: '#b7c8e1'
  on-tertiary-fixed: '#0b1c30'
  on-tertiary-fixed-variant: '#38485d'
  background: '#f7f9fb'
  on-background: '#191c1e'
  surface-variant: '#e0e3e5'
  status-active: '#16a34a'
  status-active-subtle: '#dcfce7'
  status-active-text: '#15803d'
  status-pending: '#d97706'
  status-pending-subtle: '#fef3c7'
  status-pending-text: '#b45309'
  status-destructive: '#dc2626'
  status-destructive-subtle: '#fee2e2'
  status-destructive-text: '#b91c1c'
  surface-card: '#ffffff'
  surface-border: '#e2e8f0'
  text-main: '#0f172a'
  text-muted: '#64748b'
  code-surface: '#f1f5f9'
  whatsapp-brand: '#25d366'
typography:
  display-lg:
    fontFamily: Inter
    fontSize: 32px
    fontWeight: '700'
    lineHeight: 40px
    letterSpacing: -0.02em
  headline-md:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.015em
  headline-sm:
    fontFamily: Inter
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 26px
    letterSpacing: -0.01em
  body-lg:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  body-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '400'
    lineHeight: 16px
  label-md:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: '600'
    lineHeight: 18px
    letterSpacing: 0.01em
  label-sm:
    fontFamily: Inter
    fontSize: 11px
    fontWeight: '600'
    lineHeight: 14px
    letterSpacing: 0.04em
  code-display:
    fontFamily: JetBrains Mono
    fontSize: 28px
    fontWeight: '700'
    lineHeight: 34px
    letterSpacing: 0.2em
  code-inline:
    fontFamily: JetBrains Mono
    fontSize: 13px
    fontWeight: '500'
    lineHeight: 18px
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  gutter: 1rem
  gutter-desktop: 1.5rem
  margin: 1rem
  margin-desktop: 2rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2rem
---

## Brand & Style

This design system is engineered for high-consequence administrative operations: selling, provisioning, and revoking digital access tokens in high-throughput environments. The core visual philosophy is **functional minimalism paired with defensive precision**. The system prioritizes legibility, absolute state transparency, and rapid execution across administrative and vendor roles.

### Personality & Tone
- **Sober & Authoritative:** Instills confidence through structured layouts, restrained chromatic accents, and zero decorative noise.
- **Defensive & Fail-Safe:** Prevents operational errors when managing credentials, revocations, and quotas through high-contrast status feedback, clear confirmations, and dedicated ephemeral patterns.
- **Ergonomic & Direct:** Built primarily for operators toggling between desktop back-office dashboards and mobile vendors sharing credentials via messaging tools like WhatsApp.

### Visual Architecture
The aesthetic draws from contemporary modern systems software: clean structural framing, subtle neutral borders, pure content backgrounds, and targeted semantic signals. Visual hierarchy is established via contrast, weight, and border delimitation rather than heavy gradients or decorative shadows.

## Colors

The color palette centers on a dependable blue action core paired with an uncompromising, explicit status architecture. Chromatic usage is functional: interactive primary actions and semantic states are instantly recognizable against clean neutral surfaces.

### Semantic State Mapping
- **Activa / Activo (`#16A34A` / `#DCFCE7`):** Validated, live access tokens, running products, and verified audit chains. Must always pair with visible iconography or text.
- **Activando / Suspendida / Pausado (`#D97706` / `#FEF3C7`):** Transient operational states, temporary pauses, warning capacity limits (>80%), and one-time secret notices.
- **Revocada / Retirada / Vencida (`#DC2626` / `#FEE2E2`):** Terminal lifecycle states, hard revocations, broken security chains, and quota exhaustion (100%).

### Dark Mode Principles
In dark mode (`#0F172A` canvas, `#1E293B` containers), semantic alerts retain high contrast by tinting their background containers with 15% opacity while shifting text indicators to bright foreground tints (`#4ADE80` green, `#FBBF24` amber, `#F87171` red).

## Typography

Typography prioritizes tabular numeric alignment, rapid legibility on dense layouts, and strict isolation for security secrets. 

### Typographic Roles
- **Headlines & Interface UI (`Inter`):** Neutral, modern grotesque with tight character spacing for interface titles, table columns, and form fields.
- **Cryptographic & Operational Data (`JetBrains Mono`):** Dedicated to 6-digit access PINs, token hashes (`pak_...`), localized timestamp logs, and copyable WhatsApp payloads. 

### Numeric Displays
PIN presentations use `code-display` with wide letter spacing (`0.2em`) to eliminate visual ambiguity between characters (e.g., `0` vs `O`, `1` vs `I`). Monospace numerals (`tnum`) must be enforced across all table metrics and quota bars.

## Layout & Spacing

The layout is built on a responsive container model capped at a maximum width of `1080px` on desktop, ensuring high density without excessive horizontal gaze drift.

### Responsive Breakpoints
- **Mobile (`320px – 767px`):** Single-column layout. Tabular data transforms completely into individual, vertically stacked cards. Inner padding uses `space-md` (`1rem`). Outer margins are constrained to `margin` (`1rem`).
- **Desktop (`768px – 1080px+`):** Full data table views with multi-column alignment, sticky table headers, unified filter toolbars, and `gutter-desktop` (`1.5rem`).

### Ergonomics
All interactive triggers (buttons, segmented tab triggers, form inputs) must satisfy an absolute minimum touch target of `44px` height and width on mobile viewports to accommodate field vendors operating with one hand.

## Elevation & Depth

This design system avoids heavy drop shadows and decorative blurs in favor of **structural containment with low-contrast borders**. This creates a crisp, lightweight, and performant back-office interface.

### Depth Layers
- **Base Canvas (Level 0):** `#F8FAFC` (Dark: `#0F172A`). The fundamental canvas surface.
- **Card Surfaces (Level 1):** `#FFFFFF` (Dark: `#1E293B`) bounded by a subtle `1px solid #E2E8F0` border (Dark: `#334155`). No drop shadow is applied in default states.
- **Focus & Floating Panels (Level 2):** Dropdowns, popovers, and sticky sub-navigation bars use a light ambient shadow (`0 4px 12px rgba(15, 23, 42, 0.06)`) paired with a `1px` border.
- **Critical Action Overlays (Level 3):** Modal sheets and one-time secret viewports sit atop an opaque structural backdrop: `rgba(15, 23, 42, 0.6)` with backdrop blur `2px` to prevent background distraction.

## Shapes

The interface utilizes a standardized rounded profile (`roundedness: 2`, matching `8px` to `10px` base radius), providing a modern, professional appearance that feels approachable yet utilitarian.

### Geometry Rules
- **Inputs, Buttons, and Badges:** `8px` (`0.5rem`) for compact components and interactive triggers.
- **Cards and Dialog Containers:** `12px` to `16px` (`0.75rem` to `1rem`) for larger surface areas.
- **Status Pills & Quota Tracks:** Full pill geometry (`9999px`) for status tags and progress meters.

## Components

### 1. Action Buttons
- **Touch Target:** Minimum height of `44px` across all devices.
- **Primary:** Deep blue (`#2563EB`), text white, bold 14px, 8px radius. Active state scales to `98%`.
- **Secondary / Ghost:** Outlined with `1px #E2E8F0`, background transparent, text `#0F172A`.
- **WhatsApp Action:** Dedicated `#25D366` green background, white bold text, with explicit messaging icon.

### 2. Status Chips & Badges
- Pill-shaped (`rounded-full`), padding `4px 10px`, typography `label-sm`.
- **ACTIVA / ACTIVO:** Green text (`#15803D`) over light green background (`#DCFCE7`).
- **ACTIVANDO / SUSPENDIDA:** Amber text (`#B45309`) over light amber (`#FEF3C7`).
- **REVOCADA / RETIRADA / VENCIDA:** Red text (`#B91C1C`) over light red (`#FEE2E2`).

### 3. Ephemeral Secret Card ("Se muestra UNA sola vez")
- **Container:** High-visibility banner featuring a `2px` amber border (`#D97706`) and a light background tint.
- **Content:** Large warning label ("IMPORTANTE: Este secreto no volverá a mostrarse"), a high-contrast mono box (`code-display`) isolating the 6-digit PIN, and a copyable product link.
- **Action Group:** Full-width mobile buttons for:
  1. *Copiar mensaje para WhatsApp* (pre-formatted client copy).
  2. *Copiar enlace directo*.
  3. *Ya lo copié / Cerrar* (requires confirmation before dismissing).

### 4. Quota Progress Bar ("Uso del Cupo")
- Track height: `8px`, background `#E2E8F0`, radius `9999px`.
- Fill color adapts automatically based on percentage consumed:
  - `< 75%`: Primary blue (`#2563EB`)
  - `75% - 95%`: Amber warning (`#D97706`)
  - `100%`: Destructive red (`#DC2626`)
- Metric header displays monospace usage (e.g., `24 / 30 accesos`).

### 5. Responsive Data Representations
- **Desktop (Tables):** Compact table with sorting headers, subtle divider lines (`#E2E8F0`), and right-aligned action menus.
- **Mobile (Stacked Cards):** Multi-row table collapsed into individual cards. Card top displays Title + Status badge; middle displays key/value data (creation date, vendor, quota); bottom houses a `44px` action row.