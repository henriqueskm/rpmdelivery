/** What the colors of the order pins mean. */
export function MapTones() {
  return <>
    <span className="ops-map-tone" data-tone="green">no prazo</span>
    <span className="ops-map-tone" data-tone="orange">prazo perto</span>
    <span className="ops-map-tone" data-tone="late">vencido ou quase</span>
  </>;
}
