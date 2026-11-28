import 'server-only';

// GeoNames IDs for the six city centres. Districts have their own IDs.
export const PUBLIC_DEMO_AI_PLACES = Object.freeze([
    'geonames:1816670', // Beijing
    'geonames:1796236', // Shanghai
    'geonames:1809858', // Guangzhou
    'geonames:1795565', // Shenzhen
    'geonames:1799962', // Nanjing
    'geonames:1800163', // Nanchang
]);

export function publicDemoEnabled() {
    return process.env.HIKARI_PUBLIC_DEMO === '1';
}

export function isWeatherOnlyPlace(placeId: string) {
    return publicDemoEnabled() && !PUBLIC_DEMO_AI_PLACES.includes(placeId);
}
