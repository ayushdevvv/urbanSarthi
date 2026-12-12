from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine,text
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from app.api.field_live import router,get_db

def test_live(monkeypatch):
    monkeypatch.setenv('IOT_DEMO_KEY','test-key')
    engine=create_engine('sqlite://',connect_args={'check_same_thread':False},poolclass=StaticPool)
    with engine.begin() as c:c.execute(text('CREATE TABLE field_live (id INTEGER PRIMARY KEY, device_id TEXT, received_at TEXT, payload TEXT)'))
    app=FastAPI();app.include_router(router)
    def db():
        with Session(engine) as s:yield s
    app.dependency_overrides[get_db]=db
    client=TestClient(app); headers={'X-Device-ID':'ESP32-test','X-Ingestion-Key':'test-key'}
    assert client.get('/iot/latest').json()=={'devices':[]}
    assert client.post('/iot/telemetry',json={'sample_id':1},headers={**headers,'X-Ingestion-Key':'wrong'}).status_code==401
    assert client.post('/iot/telemetry',json={'sample_id':1,'pm25_ug_m3':12.5,'gps_fix':False},headers=headers).status_code==202
    assert client.get('/iot/latest').json()['devices'][0]['reading']['pm25_ug_m3']==12.5
    assert client.post('/iot/telemetry',json={'sample_id':2,'pm25_ug_m3':-1},headers=headers).status_code==422
    assert len(client.get('/iot/history').json()['readings'])==1
