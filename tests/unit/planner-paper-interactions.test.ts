import { describe, expect, it } from 'vitest';
import { PaperWheelGesture } from '@/components/planner/paper-wheel';
import { leafPages, sewnLeafSlices } from '@/components/planner/paper-leaf';
import { mergePaperFiles } from '@/components/planner/paper-file-stack';
describe('local paper gestures and physical leaf mapping',()=>{
  it('normalizes lines/pages and permits one turn for an entire inertial burst',()=>{
    const wheel=new PaperWheelGesture();
    expect(wheel.consume(1,1,600,0)).toBe(0);
    expect(wheel.consume(2,1,600,20)).toBe(0);
    expect(wheel.consume(1,1,600,40)).toBe(1);
    for(let n=60;n<1000;n+=20)expect(wheel.consume(100,0,600,n)).toBe(0);
    expect(wheel.consume(-1,2,600,1300)).toBe(-1);
  });
  it('maps outgoing right/target left on forward and the symmetric reverse',()=>{
    expect(leafPages(0,2,2)).toEqual({forward:true,front:1,back:2,stationary:0});
    expect(leafPages(4,2,2)).toEqual({forward:false,front:4,back:3,stationary:5});
    expect(leafPages(0,1,1)).toEqual({forward:true,front:0,back:1,stationary:0});
  });
  it('joins the curved sheet without dropping or mirroring the receiving-page text',()=>{
    for(const forward of [true,false]){
      const slices=sewnLeafSlices(402.5,forward),size=slices[0].width;
      expect(slices.reduce((total,slice)=>total+slice.width,0)).toBe(402.5);
      slices.forEach((slice,index)=>{
        expect(slice.left+slice.back+slice.width).toBe(402.5);
        if(index)expect(slice.left-slices[index-1].left).toBe(forward?size:-size);
      });
      expect(slices.map(slice=>slice.back)).toEqual(sewnLeafSlices(402.5,!forward).map(slice=>slice.left));
    }
  });
  it('retains all files across a batch boundary and refreshes duplicated identities',()=>{
    const first=Array.from({length:50},(_,n)=>({id:String(n),label:'old'}));
    const result=mergePaperFiles(first,[{id:'49',label:'updated'},{id:'50',label:'tail'}]);
    expect(result).toHaveLength(51);expect(result[0].id).toBe('0');expect(result[49].label).toBe('updated');expect(result[50].id).toBe('50');
  });
});
