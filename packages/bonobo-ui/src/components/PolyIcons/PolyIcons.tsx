/**
 * Inline SVG icons from the glyphs-poly icon set (MIT license).
 * Colors are parameterized via props to match our category palette.
 *
 * Each icon accepts: size (default 22), primary (main fill), secondary (accent fill).
 * Original source: https://icon-sets.iconify.design/glyphs-poly/
 */

interface PolyIconProps {
  size?: number;
  primary: string;
  secondary: string;
}

export function PolyBrain({ size = 22, primary, secondary }: PolyIconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 80 80">
      <g fill="none">
        <path fill={primary} fillRule="evenodd" d="M19 40.421h14a4 4 0 0 1 4 4V64.07a4 4 0 1 1-8 0v-6.807h-1.105a4 4 0 0 1-6.698 3.766l-.172-.169a6.769 6.769 0 0 1 4.744-11.597H29v-.842H18a7 7 0 0 1-7-7V38.58a7 7 0 0 1 7-7h11v-.842h-3.231a6.769 6.769 0 0 1-4.744-11.597l.172-.169a4 4 0 0 1 6.698 3.766H29V15.93a4 4 0 1 1 8 0v19.649a4 4 0 0 1-4 4H19z" clipRule="evenodd" />
        <path fill={secondary} d="M33 40.421v-2zm-14 0h-2a2 2 0 0 0 2 2zm10 23.65h-2zm0-6.808h2a2 2 0 0 0-2-2zm-1.105 0v-2a2 2 0 0 0-1.948 2.455zM19 40h-2zm14-1.579H19v4h14zm6 6a6 6 0 0 0-6-6v4a2 2 0 0 1 2 2zm0 8.842v-8.842h-4v8.842zm0 10.807V53.263h-4V64.07zm-6 6a6 6 0 0 0 6-6h-4a2 2 0 0 1-2 2zm-6-6a6 6 0 0 0 6 6v-4a2 2 0 0 1-2-2zm0-6.807v6.807h4v-6.807zM21 40v-.42h-4V40zm0 .421v-.42h-4v.42z" />
        <path fill={primary} fillRule="evenodd" d="M61 40.421H47a4 4 0 0 0-4 4V64.07a4 4 0 1 0 8 0v-6.807h1.105a4 4 0 0 0 6.698 3.766l.172-.169a6.769 6.769 0 0 0-4.744-11.597H51v-.842h11a7 7 0 0 0 7-7V38.58a7 7 0 0 0-7-7H51v-.842h3.231a6.769 6.769 0 0 0 4.744-11.597l-.172-.169a4 4 0 0 0-6.698 3.766H51V15.93a4 4 0 1 0-8 0v19.649a4 4 0 0 0 4 4h14z" clipRule="evenodd" />
        <path fill={secondary} d="M61 40.421h2a2 2 0 0 1-2 2zm-10 23.65h2zm0-6.808h-2a2 2 0 0 1 2-2zm1.105 0v-2a2 2 0 0 1 1.948 2.455zM59 40v-.42h4V40zm0 .421v-.42h4v.42z" />
      </g>
    </svg>
  );
}

export function PolyFile({ size = 22, primary, secondary }: PolyIconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 80 80">
      <g fill="none">
        <path fill={primary} fillRule="evenodd" d="M45.17 15.176a4 4 0 0 0-2.828-1.171L24 14.003a4 4 0 0 0-4 4v44a4 4 0 0 0 4 4h32a4 4 0 0 0 4-4V31.66a4 4 0 0 0-1.172-2.83l-.2-.2c.459.527.09 1.37-.628 1.37H48a4 4 0 0 1-4-4V16c0-.71.826-1.08 1.353-.642z" clipRule="evenodd" />
        <path fill={secondary} d="M58.586 28.586L45.414 15.414A.828.828 0 0 0 44 16v10a4 4 0 0 0 4 4h10a.828.828 0 0 0 .586-1.414" />
      </g>
    </svg>
  );
}

export function PolyLayerGroup({ size = 22, primary, secondary }: PolyIconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 80 80">
      <g fill="none" fillRule="evenodd" clipRule="evenodd">
        <path fill={primary} d="M40.788 16.338a2 2 0 0 0-1.576 0L16.29 26.162c-1.616.692-1.616 2.984 0 3.676l22.923 9.824a2 2 0 0 0 1.576 0l22.923-9.824c1.616-.692 1.616-2.984 0-3.676zm-16.59 17.434l-7.909 3.39c-1.616.692-1.616 2.984 0 3.676l22.923 9.824a2 2 0 0 0 1.576 0l22.923-9.824c1.616-.692 1.616-2.984 0-3.676l-7.91-3.39l-14.816 6.35a2.5 2.5 0 0 1-1.97 0zm0 11l-7.909 3.39c-1.616.692-1.616 2.984 0 3.676l22.923 9.824a2 2 0 0 0 1.576 0l22.923-9.824c1.616-.692 1.616-2.984 0-3.676l-7.91-3.39l-14.816 6.35a2.5 2.5 0 0 1-1.97 0z" />
        <path fill={secondary} d="m24.199 33.772l-7.91 3.39c-1.616.692-1.616 2.984 0 3.676l22.923 9.824a2 2 0 0 0 1.576 0l22.923-9.824c1.616-.692 1.616-2.984 0-3.676l-7.91-3.39l-14.816 6.35a2.5 2.5 0 0 1-1.97 0z" />
      </g>
    </svg>
  );
}

export function PolyTools({ size = 22, primary, secondary }: PolyIconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 80 80">
      <g fill="none">
        <path fill={primary} fillRule="evenodd" d="m11.626 20.11l2.042 2.043l.354.353l4.949 4.95l.003-.004l3.155 3.156l6.688-1.792l1.791-6.687l-3.155-3.156l.003-.003l-4.95-4.95l-.353-.353l-2.042-2.042a15.589 15.589 0 0 1 20.255 20.566L64.07 55.895a6 6 0 0 1-8.485 8.485L39.128 47.923a7 7 0 0 0-11.568-6.367A15.59 15.59 0 0 1 11.625 20.11" clipRule="evenodd" />
        <path fill={secondary} d="M27.272 41.829a7 7 0 1 1 9.9 9.9L20.907 67.991a2 2 0 0 1-2.829 0l-7.07-7.072a2 2 0 0 1 0-2.828z" />
        <path fill={secondary} fillRule="evenodd" d="m11.626 20.11l2.042 2.042l.353.354l4.95 4.949l.003-.003l3.155 3.155l6.688-1.791l1.791-6.688l-3.155-3.156l.003-.003l-4.95-4.949l-.353-.353l-2.042-2.042a15.59 15.59 0 0 1 16.954 3.394a15.589 15.589 0 1 1-25.44 5.09" clipRule="evenodd" />
      </g>
    </svg>
  );
}

export function PolyGlobe({ size = 22, primary, secondary }: PolyIconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 80 80">
      <g fill="none">
        <path fill={primary} d="M29.393 14.393a27.717 27.717 0 1 1 21.214 51.214a27.717 27.717 0 0 1-21.214-51.214" />
        <path fill={secondary} fillRule="evenodd" d="M29.058 56.13a42.15 42.15 0 0 1 6.93-43.551c2.66-.389 5.362-.39 8.021 0a42.15 42.15 0 0 1-.001 54.85a27.7 27.7 0 0 1-8.014 0a42.1 42.1 0 0 1-6.936-11.298m2.771-31.112A39.1 39.1 0 0 1 40 12.638a39.15 39.15 0 0 1 .003 54.728a39.15 39.15 0 0 1-8.172-42.347" clipRule="evenodd" />
        <path fill={secondary} fillRule="evenodd" d="M13.618 31.5a28 28 0 0 1 1.163-3h50.436a28 28 0 0 1 1.163 3zm.73 19a28 28 0 0 1-1.032-3h53.365a28 28 0 0 1-1.032 3z" clipRule="evenodd" />
      </g>
    </svg>
  );
}

export function PolySearch({ size = 22, primary, secondary }: PolyIconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 80 80">
      <g fill="none">
        <path fill={secondary} fillRule="evenodd" d="M63.453 67.749L50.725 55.017a2.998 2.998 0 1 1 4.24-4.24l12.73 12.732a2.998 2.998 0 0 1-4.242 4.24" clipRule="evenodd" />
        <path fill={primary} d="M15.597 29.069a19.053 19.053 0 1 1 36.807 9.863a19.053 19.053 0 0 1-36.808-9.863" />
      </g>
    </svg>
  );
}

export function PolyPlug({ size = 22, primary, secondary }: PolyIconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 80 80">
      <g fill="none">
        <path fill={primary} fillRule="evenodd" d="M30 14a3 3 0 0 1 3 3v8a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2v-8a3 3 0 0 1 3-3m21 13a2 2 0 0 0 2-2v-8a3 3 0 1 0-6 0v8a2 2 0 0 0 2 2z" clipRule="evenodd" />
        <path stroke={secondary} strokeLinecap="round" strokeLinejoin="round" strokeWidth="4" d="M40 53v10" />
        <path fill={secondary} fillRule="evenodd" d="M58.34 35A1.66 1.66 0 0 0 60 33.34V29a2 2 0 0 0-2-2H22a2 2 0 0 0-2 2v4.34c0 .917.743 1.66 1.66 1.66c.915 0 1.65.745 1.744 1.656a16 16 0 0 0 1.132 4.467l.2.482a16 16 0 0 0 8.659 8.66l.482.199a16 16 0 0 0 12.246 0l.482-.2a16 16 0 0 0 8.66-8.659l.199-.482c.596-1.44.973-2.945 1.132-4.467c.095-.911.829-1.656 1.745-1.656" clipRule="evenodd" />
      </g>
    </svg>
  );
}

export function PolyClock({ size = 22, primary, secondary }: PolyIconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 80 80">
      <g fill="none">
        <path fill={primary} stroke={primary} strokeLinecap="round" strokeLinejoin="round" strokeWidth="4" d="M28.686 12.687a29.564 29.564 0 1 1 22.628 54.627a29.564 29.564 0 0 1-22.628-54.627" opacity="0.3" />
        <path fill={secondary} d="M50.502 29.569a2 2 0 1 0-3.177-2.43zm-9.658 6.04a2 2 0 1 0 3.177 2.43zm16.71 16.676a2 2 0 0 0 1.979-3.477zM44.47 40.238a2 2 0 0 0-1.978 3.477zM38 40.001a2 2 0 0 1 2-2v-4a6 6 0 0 0-6 6zm2 2a2 2 0 0 1-2-2h-4a6 6 0 0 0 6 6zm2-2a2 2 0 0 1-2 2v4a6 6 0 0 0 6-6zm-2-2a2 2 0 0 1 2 2h4a6 6 0 0 0-6-6zm7.324-10.863l-6.48 8.471l3.176 2.43l6.481-8.47zm12.208 21.67l-15.064-8.57l-1.978 3.477l15.064 8.57z" />
      </g>
    </svg>
  );
}

export function PolyWindow({ size = 22, primary, secondary }: PolyIconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 80 80">
      <g fill="none" stroke={secondary} strokeLinecap="round" strokeLinejoin="round" strokeWidth="4">
        <path fill={primary} d="M16 18a2 2 0 0 1 2-2h44a2 2 0 0 1 2 2v44a2 2 0 0 1-2 2H18a2 2 0 0 1-2-2z" />
        <path d="M64 40H16m24-24v48" />
      </g>
    </svg>
  );
}

export function PolyWrench({ size = 22, primary, secondary }: PolyIconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 80 80">
      <g fill="none" fillRule="evenodd" clipRule="evenodd">
        <path fill={primary} d="M32.185 10.684V7.796a15.588 15.588 0 0 0-2.187 27.654a8 8 0 0 0-.033.733v32a8 8 0 1 0 16 0v-32q0-.243-.014-.483l.028-.016a15.589 15.589 0 0 0-1.794-27.888v10.387h-.005v4.463l-5.995 3.461l-5.996-3.461v-4.463h-.004v-7.5" />
        <path fill={secondary} d="M32.16 8v10.387h.005v4.463l5.995 3.461l5.996-3.461v-4.463h.004V8q.919.383 1.794.888A15.588 15.588 0 1 1 32.16 8" />
      </g>
    </svg>
  );
}

export function PolyCode({ size = 22, primary, secondary }: PolyIconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 80 80">
      <g fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth="4">
        <path stroke={primary} d="m30 64.164l20-48" />
        <path stroke={secondary} d="M23 24.164L5.84 39.417a1 1 0 0 0 0 1.494L23 56.165m34-32.001l17.16 15.253a1 1 0 0 1 0 1.494L57 56.165" />
      </g>
    </svg>
  );
}

export function PolyShield({ size = 22, primary, secondary }: PolyIconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 80 80">
      <g fill="none">
        <path fill={primary} fillRule="evenodd" d="M40 70.239a45.07 45.07 0 0 1-21.855-22.08a45.07 45.07 0 0 1-2.569-30.264L40 10l24.425 7.895A45.065 45.065 0 0 1 40 70.239" clipRule="evenodd" />
        <path fill={secondary} fillRule="evenodd" d="M40 58.87a28.92 28.92 0 0 1-14.047-14.137a28.8 28.8 0 0 1-1.654-19.394L40 20.28l15.701 5.058q.431 1.617.672 3.282a28.8 28.8 0 0 1-2.325 16.112A28.92 28.92 0 0 1 40 58.87" clipRule="evenodd" />
      </g>
    </svg>
  );
}

export function PolyChartLine({ size = 22, primary, secondary }: PolyIconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 80 80">
      <g fill="none">
        <path fill={primary} d="M6.586 50.255a2 2 0 1 0 2.828 2.828zM61.74 29.042a2 2 0 1 0-2.829-2.829zM9.414 53.083l16.617-16.617l-2.828-2.828L6.586 50.255zM28.86 36.466l8.485 8.486l2.828-2.829l-8.485-8.485zm16.97 8.486l15.91-15.91l-2.829-2.829l-15.91 15.91zm-8.485 0a6 6 0 0 0 8.485 0l-2.828-2.829a2 2 0 0 1-2.829 0zM26.03 36.466a2 2 0 0 1 2.829 0l2.828-2.828a6 6 0 0 0-8.485 0z" />
        <path fill={secondary} stroke={secondary} strokeLinecap="round" strokeLinejoin="round" strokeWidth="4" d="m65.811 33.113l-10.97-10.971c-1.108-1.107-.324-3 1.242-3h9.728a3 3 0 0 1 3 3v9.728c0 1.566-1.893 2.35-3 1.243" />
        <path stroke={secondary} strokeLinecap="round" strokeLinejoin="round" strokeWidth="4" d="M8 12v54a2 2 0 0 0 2 2h62" opacity="0.4" />
      </g>
    </svg>
  );
}

export function PolyCompass({ size = 22, primary, secondary }: PolyIconProps) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 80 80">
      <g fill="none">
        <path fill={primary} d="m40 12l3.135.176l3.096.526l3.017.87l2.9 1.2l2.749 1.52l2.56 1.817L59.8 20.2l2.092 2.341l1.817 2.561l1.52 2.748l1.2 2.901l.87 3.017l.526 3.096L68 40l-.176 3.135l-.526 3.096l-.87 3.017l-1.2 2.9l-1.52 2.749l-1.817 2.56L59.8 59.8l-2.341 2.092l-2.561 1.817l-2.748 1.52l-2.901 1.2l-3.017.87l-3.096.526L40 68l-3.135-.176l-3.096-.526l-3.017-.87l-2.9-1.2l-2.749-1.52l-2.56-1.817L20.2 59.8l-2.092-2.341l-1.817-2.561l-1.52-2.748l-1.2-2.901l-.87-3.017l-.526-3.096L12 40l.176-3.135l.526-3.096l.87-3.017l1.2-2.9l1.52-2.749l1.817-2.56L20.2 20.2l2.341-2.092l2.561-1.817l2.748-1.52l2.901-1.2l3.017-.87l3.096-.526z" opacity="0.25" />
        <path fill={secondary} d="M39.072 22.321c.335-.838 1.521-.838 1.856 0l6.923 17.308a1 1 0 0 1 0 .742L40.93 57.68c-.336.838-1.522.838-1.858 0L32.15 40.37a1 1 0 0 1 0-.742z" />
      </g>
    </svg>
  );
}
