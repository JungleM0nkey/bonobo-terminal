import { SvgPanZoomViewer } from "./SvgPanZoomViewer";

const sampleSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
  <rect x="20" y="20" width="80" height="60" rx="8" fill="#4c6ef5" opacity="0.8" />
  <circle cx="140" cy="120" r="40" fill="#12b886" opacity="0.8" />
  <line x1="80" y1="60" x2="110" y2="100" stroke="#dee2e6" stroke-width="2" />
</svg>`;

export const Default = () => (
  <div style={{ height: 400, background: "#0B0D17" }}>
    <SvgPanZoomViewer svg={sampleSvg} />
  </div>
);
