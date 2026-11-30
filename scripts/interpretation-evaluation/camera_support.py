"""Precompute camera cell-area weights without reading observation labels."""
import numpy as np
from common import RESEARCH, read_json, write_json
from eye2sky import active_config
from geometry import sky_grid


def main():
    rows=[]
    for c in read_json(RESEARCH/'cohort.json')['candidates']:
        if c['tier']!='initial': continue
        config=active_config(c['station'],c['date'])
        az,el,valid=sky_grid(config)
        cells=[]
        for lowaz in range(0,360,30):
            for lowel,highel in zip([0,10,25,50],[10,25,50,90]):
                mask=valid&(az>=lowaz)&(az<lowaz+30)&(el>=lowel)&(el<highel)
                cells.append({'azimuthRange':[lowaz,lowaz+30],'elevationRange':[lowel,highel],
                              'imageAreaFraction':float(mask.sum()/valid.sum())})
        rows.append({'caseId':c['id'],'configuration':config['name'],'validPixels':int(valid.sum()),'cells':cells})
    write_json(RESEARCH/'evaluation/camera-support.json',{'version':'t09-camera-projection-v1','resolution':[264,256],
        'method':'Unchanged T03 OCam rays, direction correction and mask; weights for full48-cell production sky grid',
        'labelsRead':False,'cases':rows})


if __name__=='__main__':main()
