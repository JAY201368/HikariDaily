import { describe, expect, it } from "vitest";
import { pageAt, pageCount, spreadStart } from "@/components/planner/pagination";
import { imagePoint, translate, resize } from "@/components/planner/image-geometry";
describe("derived paper geometry", () => {
  it("counts actual column extents, including the last odd facing page", () => {
    expect(pageCount(1040, 500, 40)).toBe(2);
    expect(pageCount(1580, 500, 40)).toBe(3);
    expect(spreadStart(3, 5, 2)).toBe(2);
    expect(spreadStart(100, 5, 2)).toBe(4);
    expect(spreadStart(3, 5, 1)).toBe(3);
    expect(pageAt(1080, 500, 40)).toBe(2);
  });
  it("rejects a zero display rect and uses the displayed EXIF-oriented rect", () => {
    expect(imagePoint(1, 1, {left:0,top:0,width:0,height:10})).toBeNull();
    expect(imagePoint(60,120,{left:10,top:20,width:100,height:200})).toEqual({x:.5,y:.5});
  });
  it("clamps a shared delta without deforming the annotation", () => {
    const points=[{x:.2,y:.3},{x:.8,y:.7}];
    const moved=translate(points, .8, -.8);
    expect(moved[0].x).toBeCloseTo(.4); expect(moved[1].x).toBe(1);
    expect(moved[0].y).toBe(0); expect(moved[1].y).toBeCloseTo(.4);
    expect(points[0]).toEqual({x:.2,y:.3});
  });
  it("resizes all line points affinely and tolerates empty/degenerate legacy data", () => {
    expect(resize([], "se", {x:1,y:1})).toEqual([]);
    expect(resize([{x:.2,y:.2},{x:.5,y:.5},{x:.8,y:.8}],"se",{x:.5,y:.5})[1]).toEqual({x:.35,y:.35});
    expect(resize([{x:.5,y:.5}],"se",{x:.8,y:.8})).toEqual([{x:.5,y:.5}]);
    expect(resize([{x:.4,y:.4},{x:.4,y:.4}],"se",{x:.8,y:.9})).toEqual([{x:.4,y:.4},{x:.8,y:.9}]);
  });
});
