"""Unlabelled camera projection weights; does not read case labels or images."""
from common import RESEARCH, read_json, write_json
from eye2sky import active_config
from geometry import sky_grid

def main():
    rows=[]
    for c in read_json(RESEARCH/'cohort.json')['candidates']:
        if c['tier']!='initial':continue
        config=active_config(c['station'],c['date'])
        az,el,mask=sky_grid(config)
        cells=[]
        for low in range(0,360,30):
            for a,b in zip([0,10,25,50],[10,25,50,90]):
                cells.append({'azimuthRange':[low,low+30],'elevationRange':[a,b],
                    'imageFraction':float(((az>=low)&(az<low+30)&(el>=a)&(el<b)&mask).sum()/mask.sum())})
        rows.append({'caseId':c['id'],'configuration':config['name'],'validPixels':int(mask.sum()),'cells':cells})
    write_json(RESEARCH/'evaluation/camera-projections.json',{'version':'t09-camera-projection-v1','cases':rows})

if __name__=='__main__':main()
