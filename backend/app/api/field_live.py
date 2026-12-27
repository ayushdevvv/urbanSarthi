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

# What the sensors on the node can really measure. Anything outside is a fault, not a reading.
LIMITS = {'pm25_ug_m3': (0, 1000), 'pm10_ug_m3': (0, 1000), 'temperature_c': (-20, 65), 'humidity_percent': (0, 100), 'humidity_pct': (0, 100), 'pm1_ug_m3': (0, 1000), 'pm4_ug_m3': (0, 1000)}
ONLINE_SECONDS = 30

def _flags(reading: dict) -> list[str]:
    """Names of fields whose value the hardware cannot produce."""
    return [name for name, (low, high) in LIMITS.items() if isinstance(reading.get(name), (int, float)) and not low <= reading[name] <= high]

def _row(device_id, received_at, payload):
    reading = json.loads(payload)
    return dict(device_id=device_id, received_at=received_at, reading=reading, out_of_range=_flags(reading))

def _seconds_since(stamp: str) -> float:
    return (datetime.now(timezone.utc) - datetime.fromisoformat(stamp)).total_seconds()

@router.get('/latest')
def latest(db=Depends(get_db)):
    rows=db.execute(text('SELECT f.device_id,f.received_at,f.payload FROM field_live f JOIN (SELECT device_id,MAX(id) AS id FROM field_live GROUP BY device_id) x ON f.id=x.id ORDER BY f.id DESC')).all()
    devices=[]
    for r in rows:
        item=_row(*r); item['online']=_seconds_since(r[1])<=ONLINE_SECONDS
        if item['reading'].get('latitude') is None:
            # The antenna loses its fix indoors, so show where the device last knew it was.
            fix=db.execute(text("SELECT received_at,payload FROM field_live WHERE device_id=:d AND payload LIKE '%\"gps_fix\": true%' AND payload LIKE '%\"latitude\"%' ORDER BY id DESC LIMIT 1"),{'d':r[0]}).first()
            if fix:
                data=json.loads(fix[1])
                if data.get('latitude') is not None: item['last_position']={'latitude':data['latitude'],'longitude':data['longitude'],'at':fix[0]}
        devices.append(item)
    return {'devices':devices}

@router.get('/replay')
def replay(limit: int = 400, db=Depends(get_db)):
    """The best recent recording, for showing the network while the device is switched off.

    A gap of more than ten minutes starts a new recording. Drives with GPS are preferred,
    then longer ones. Everything here was sent by the real device.
    """
    rows=db.execute(text('SELECT device_id,received_at,payload FROM field_live ORDER BY id DESC LIMIT 20000')).all()
    by_device={}
    for r in reversed(rows): by_device.setdefault(r[0],[]).append(r)
    sessions=[]
    for readings in by_device.values():
        current=[]
        for r in readings:
            if current and (datetime.fromisoformat(r[1])-datetime.fromisoformat(current[-1][1])).total_seconds()>600:
                sessions.append(current); current=[]
            current.append(r)
        if current: sessions.append(current)
    def usable(session): return [item for item in (_row(*r) for r in session) if not item['out_of_range'] and item['reading'].get('pm25_ug_m3') is not None]
    sessions=[u for u in (usable(x) for x in sessions if len(x)>=10) if len(u)>=10]
    if not sessions: return {'available':False,'readings':[],'message':'No recording of ten or more readings has been stored yet.'}
    located=lambda x: sum(1 for item in x if item['reading'].get('latitude') is not None)
    best=max(sessions,key=lambda x:(located(x)>=10,min(len(x),limit),x[-1]['received_at']))
    step=max(1,len(best)//max(1,min(limit,1000)))
    picked=best[::step]
    return {'available':True,'device_id':best[0]['device_id'],'started_at':best[0]['received_at'],'ended_at':best[-1]['received_at'],'total_readings':len(best),'has_gps':located(best)>=2,'readings':picked}

@router.get('/history')
def history(db=Depends(get_db)):
    rows=db.execute(text('SELECT device_id,received_at,payload FROM field_live ORDER BY id DESC LIMIT 100')).all()
    return {'readings':[_row(*r) for r in rows]}

@router.get('/overview')
def overview(hours: int = 24, db=Depends(get_db)):
    cutoff = (datetime.now(timezone.utc)-timedelta(hours=24)).isoformat()
    where = ' WHERE received_at >= :cutoff' if hours != 0 else ''
    params = {'cutoff': cutoff} if hours != 0 else {}
    count, devices, first, last = db.execute(text('SELECT COUNT(*), COUNT(DISTINCT device_id), MIN(received_at), MAX(received_at) FROM field_live'+where),params).one()
    return {'samples':count,'devices':devices,'first_received_at':first,'last_received_at':last,'window_hours':24 if hours != 0 else None}
