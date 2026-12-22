// Encoded polyline with 5 decimals (~1 m), Mapbox's "polyline": a street path as a short text. Pure.

type Point = { latitude: number; longitude: number };

/** Stops at the first broken pair: a cut text gives a shorter line, never a wrong one. */
export function decodePolyline(text: string): Point[] {
  const points: Point[] = [];
  let index = 0, latitude = 0, longitude = 0;
  const next = () => {
    let shift = 0, value = 0, byte: number;
    do {
      byte = text.charCodeAt(index++) - 63;
      if (!(byte >= 0 && byte < 64) || shift > 25) return null;
      value |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    return value & 1 ? ~(value >> 1) : value >> 1;
  };
  while (index < text.length) {
    const dLat = next(), dLng = dLat === null ? null : next();
    if (dLat === null || dLng === null) break;
    latitude += dLat; longitude += dLng;
    points.push({ latitude: latitude / 1e5, longitude: longitude / 1e5 });
  }
  return points;
}

export function encodePolyline(points: Point[]): string {
  let latitude = 0, longitude = 0, text = "";
  const add = (delta: number) => {
    let value = delta < 0 ? ~(delta << 1) : delta << 1;
    while (value >= 32) { text += String.fromCharCode((32 | (value & 31)) + 63); value >>= 5; }
    text += String.fromCharCode(value + 63);
  };
  for (const point of points) {
    const lat = Math.round(point.latitude * 1e5), lng = Math.round(point.longitude * 1e5);
    add(lat - latitude); add(lng - longitude);
    latitude = lat; longitude = lng;
  }
  return text;
}
