"""Simple authenticated field feed; accepts partial readings without inventing GPS."""
import os, hmac, re
from datetime import datetime, timezone, timedelta
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from sqlalchemy import text
from app.db import get_db
from pydantic import BaseModel, ConfigDict, Field
import json
router = APIRouter(prefix='/iot', tags=['Live IoT'])
class Reading(BaseModel):
    model_config = ConfigDict(extra='allow', allow_inf_nan=False)
    sample_id: int = Field(ge=0)
    pm25_ug_m3: float | None = Field(None, ge=0)
    pm10_ug_m3: float | None = Field(None, ge=0)
    latitude: float | None = Field(None, ge=-90, le=90)
    longitude: float | None = Field(None, ge=-180, le=180)
    gps_fix: bool = False

@router.post('/telemetry', status_code=202)
async def receive(request: Request, x_device_id: str = Header(), x_ingestion_key: str = Header(), db=Depends(get_db)):
    key=os.getenv('IOT_DEMO_KEY','')
    if not key or not hmac.compare_digest(key,x_ingestion_key): raise HTTPException(401,'Invalid ingestion key')
    if not re.fullmatch(r'[A-Za-z0-9_.-]{3,80}',x_device_id): raise HTTPException(422,'Invalid device ID')
    body=await request.body()
    if len(body)>8192: raise HTTPException(413,'Reading too large')
    try:
        data=Reading.model_validate_json(body).model_dump(mode='json')
        if not data['gps_fix']: data['latitude']=data['longitude']=None
        # Public feed excludes precise coordinates unless explicitly enabled.
        if os.getenv('IOT_SHARE_GPS')!='true':
            for k in ('latitude','longitude','altitude_m','course_deg'): data.pop(k,None)
        encoded=json.dumps(data,allow_nan=False)
    except (ValueError,TypeError): raise HTTPException(422,'Invalid sensor reading')
    now=datetime.now(timezone.utc).isoformat()
    db.execute(text('INSERT INTO field_live (device_id, received_at, payload) VALUES (:d,:t,:p)'),dict(d=x_device_id,t=now,p=encoded)); db.commit()
    return {'accepted':True,'device_id':x_device_id,'received_at':now}

@router.get('/latest')
def latest(db=Depends(get_db)):
    rows=db.execute(text('SELECT f.device_id,f.received_at,f.payload FROM field_live f JOIN (SELECT device_id,MAX(id) AS id FROM field_live GROUP BY device_id) x ON f.id=x.id ORDER BY f.id DESC')).all()
    return {'devices':[dict(device_id=r[0],received_at=r[1],reading=json.loads(r[2])) for r in rows]}

@router.get('/history')
def history(db=Depends(get_db)):
    rows=db.execute(text('SELECT device_id,received_at,payload FROM field_live ORDER BY id DESC LIMIT 100')).all()
    return {'readings':[dict(device_id=r[0],received_at=r[1],reading=json.loads(r[2])) for r in rows]}

@router.get('/overview')
def overview(hours: int = 24, db=Depends(get_db)):
    cutoff = (datetime.now(timezone.utc)-timedelta(hours=24)).isoformat()
    where = ' WHERE received_at >= :cutoff' if hours != 0 else ''
    params = {'cutoff': cutoff} if hours != 0 else {}
    count, devices, first, last = db.execute(text('SELECT COUNT(*), COUNT(DISTINCT device_id), MIN(received_at), MAX(received_at) FROM field_live'+where),params).one()
    return {'samples':count,'devices':devices,'first_received_at':first,'last_received_at':last,'window_hours':24 if hours != 0 else None}
