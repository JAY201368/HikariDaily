/** Research-only interpolation of original candidate quality, never native output. */
import {createSpatialInterpolator,position,direction,sphereExit,add,scale,coordinates,rad} from '../../src/domain/photography/sunset-physics/geometry';
import type {SunsetSamplePoint} from '../../src/domain/photography/sunset-input';

type Contribution={point:SunsetSamplePoint;heightKm:number;quality:number};
export function baselineAngularProjection(center:{latitude:number;longitude:number},points:SunsetSamplePoint[],contributions:Contribution[]) {
  const locate=createSpatialInterpolator(points,center,500,6371000),origin=position(center,0,6371000);
  const cells=[];
  for(let az=0;az<360;az+=30)for(const [low,high] of [[0,10],[10,25],[25,50],[50,90]]){
    const altitude=Math.asin((Math.sin(rad(low))+Math.sin(rad(high)))/2)*180/Math.PI;
    const ray=direction(center,az+15,altitude),qualities=[];let missing=false;
    for(const heightKm of [1.5,5,10]){
      const distance=sphereExit(origin,ray,6371000+heightKm*1000);
      const receiver=distance===null?null:coordinates(add(origin,scale(ray,distance)));
      const stencil=receiver?locate(receiver):null;
      if(!stencil){missing=true;continue;}
      const parts=stencil.map(v=>({weight:v.weight,value:contributions.find(c=>c.heightKm===heightKm&&c.point.distanceKm===points[v.index].distanceKm&&c.point.bearing===points[v.index].bearing)?.quality}));
      if(parts.some(v=>v.value===undefined)){missing=true;continue;}
      qualities.push(parts.reduce((sum,v)=>sum+v.weight*v.value!,0));
    }
    qualities.sort((a,b)=>b-a);
    const score=missing||qualities.length!==3?null:.8*qualities[0]+.2*qualities.reduce((a,b)=>a+b,0)/3;
    cells.push({azimuthRange:[az,az+30] as [number,number],elevationRange:[low,high] as [number,number],score,
      support:score===null?'outside-original-sampling-hull-or-missing-layer':'research-candidate-quality-interpolation'});
  }
  return {version:'baseline-angular-interpolation-v1',threshold:.15,cells,
    approximation:'Original16-point candidate-quality interpolation inside its hull; equal-solid-angle bin midpoint quadrature; no unobserved sector filled from one point'};
}
