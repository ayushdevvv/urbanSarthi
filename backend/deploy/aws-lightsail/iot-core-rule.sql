-- Attach to an AWS IoT Core Rule after creating the device Thing/certificate.
-- Topic format: urbansaarthi/v1/devices/{ThingName}/telemetry
SELECT *, topic(4) AS device_id
FROM 'urbansaarthi/v1/devices/+/telemetry'
