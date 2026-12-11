# Research notes and engineering implications

These references informed the UrbanSaarthi mobile monitoring and decision design. They are precedents and methodology references, not evidence that a low-cost PMS5003 node has the same accuracy as a research instrument.

## Mobile monitoring precedents

### Breathe London mobile monitoring (United Kingdom)

The Greater London Authority's dataset describes two Google Street View cars equipped with research-grade/reference-type monitors. It reports fast-response pollution measurements at approximately 1–10 second intervals, across multiple pollutants and roads. The National Physical Laboratory performed regular instrument checks and periodic calibration. This supports the idea of mobile, geotagged measurements at high spatial/temporal resolution, and the need for independent instrument checks. It is a car-based campaign, not a claim that every UK bus carries sensors.

Source: [Breathe London Mobile Monitoring, National Data Library / data.gov.uk](https://www.data.gov.uk/dataset/abdd95eb-a630-457f-bdff-cf61759beccb/breathe-london-mobile-monitoring1).

### Valladolid urban buses (Spain, 2026 study)

IDAEA-CSIC reported a mobile PM2.5 monitoring project using sensors installed on three urban buses in Valladolid over seven months. The project describes identifying local pollution hotspots that fixed stations may not resolve and supporting more targeted traffic-policy decisions. This is the closest direct precedent for the bus-mounted sensor concept in this prototype.

Source: [A CSIC project turns urban buses into mobile laboratories to assess air quality in real time, 8 May 2026](https://idaea.csic.es/news/a-csic-project-turns-urban-buses-into-mobile-laboratories-to-assess-air-quality-in-real-time/).

## AQI versus high-frequency PM concentration

CPCB's AQI methodology computes pollutant sub-indices using concentration breakpoints and averaging/data-sufficiency rules; it does not define a five-second single-PM2.5 sample as a complete official AQI. The published method notes the requirement for multiple pollutant sub-indices and minimum hourly data coverage for a full AQI calculation. UrbanSaarthi therefore stores and exposes five-second PM2.5/PM10 concentrations, then describes route output as an indicative exposure comparison rather than CPCB AQI.

Source: [CPCB: How AQI is calculated](https://airquality.cpcb.gov.in/ccr_docs/How_AQI_Calculated.pdf).

## AWS device transport

AWS IoT Core supports MQTT with X.509 client certificate authentication over TLS and an IoT policy for per-device authorization. This is a suitable production-scale evolution when the fleet needs brokered messaging and device certificate lifecycle management. The first UrbanSaarthi pilot remains HTTPS batch ingestion into FastAPI because it is simpler to debug with one prototype and preserves the current backend contract.

Sources: [AWS IoT security](https://docs.aws.amazon.com/iot/latest/developerguide/iot-security.html), [AWS IoT Core protocols](https://docs.aws.amazon.com/iot/latest/developerguide/protocols.html), [AWS IoT Core FAQs](https://aws.amazon.com/iot-core/faqs/).

## How these references shape the implementation

1. **Measure on the road, not only at fixed points.** Each node submits GPS-tagged particulate concentration so spatial variation can emerge within one city.
2. **Preserve raw measurements.** Keep raw and corrected values, sample time, receive time, device identity, quality flags and calibration status. Calibration changes apply only to new records, leaving an audit trail.
3. **Make route decisions conditional on actual coverage.** A measured clean-air score is assigned only when recent sensor passes cover a useful part of the candidate route. Unmonitored roads are marked unknown, not clean.
4. **Use the data operationally.** Compare routes for school buses and pedestrians, prioritize ambulance travel time, assess exposure near schools/hospitals, and create human-reviewed municipal inspection leads.
5. **Validate before making health or regulatory claims.** Co-locate low-cost devices with a reference monitor, assess humidity/temperature effects, verify sensor inlet placement and recalibrate periodically. A bus exhaust plume or poor airflow can make a reading unrepresentative.
6. **Keep the cloud path incremental.** HTTPS batch + offline retry proves the prototype. AWS IoT Core with mutual TLS and a durable rules/queue adapter is the future fleet-scale transport layer, not a dependency for the finale demo.

The system is a decision-support prototype. It does not provide clinical advice, regulatory compliance determinations, automatic traffic-signal writes or autonomous vehicle dispatch.
