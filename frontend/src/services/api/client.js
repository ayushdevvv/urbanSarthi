import {
  readApiSnapshot,
  storeApiSnapshot,
  publishDataStatus,
  createDataStatusContext
} from '../apiSnapshot.js';

const DEFAULT_API_URL = import.meta.env.PROD
  ? '/api/v1'
  : 'http://127.0.0.1:8000/api/v1';

const FALLBACK_GRACE_MS = 40_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 70_000;
const ATTEMPT_TIMEOUT_MS = 9_000;
const MEDIA_UPLOAD_TIMEOUT_MS = 900_000;

async function waitForFallbackGrace(
  startedAt,
  graceMs = FALLBACK_GRACE_MS
) {
  const remaining = graceMs - (Date.now() - startedAt);

  if (remaining > 0) {
    await new Promise((resolve) =>
      globalThis.setTimeout(resolve, remaining + 2)
    );
  }
}

export const API_BASE_URL = (
  import.meta.env.VITE_API_URL ||
  import.meta.env.VITE_API_BASE_URL ||
  DEFAULT_API_URL
).replace(/\/$/, '');

export class ApiError extends Error {
  constructor(message, status, payload) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
  }
}

function requestCacheKey(path, body) {
  if (typeof body !== 'string' || !body) return path;

  let hash = 2166136261;

  for (let index = 0; index < body.length; index += 1) {
    hash ^= body.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return `${path}::${(hash >>> 0).toString(16)}`;
}

export async function request(path, options = {}) {
  const requestStartedAt = Date.now();

  const routePathAtRequestStart =
    typeof window === 'undefined'
      ? '/'
      : window.location.pathname;

  const statusContext = createDataStatusContext(
    routePathAtRequestStart
  );

  const publishStatus = (detail) =>
    publishDataStatus(detail, statusContext);

  const headers = new Headers(options.headers || {});

  const method = String(
    options.method || 'GET'
  ).toUpperCase();

  const isFormData = options.body instanceof FormData;

  const privatePath =
    /^\/(?:auth(?:\/|\?|$)|trips(?:\/|\?|$)|users(?:\/|\?|$)|profile(?:\/|\?|$)|analytics\/my-mobility(?:\/|\?|$)|agent(?:\/|\?|$)|routing\/(?:geocode|reverse-geocode|suggest)(?:\/|\?|$))/i.test(
      path
    );

  const cacheEligible =
    (method === 'GET' && !privatePath) ||
    (
      options.cacheResponse === true &&
      typeof options.body === 'string'
    );

  const cacheKey =
    method === 'GET'
      ? path
      : requestCacheKey(path, options.body);

  publishStatus({
    type: 'pending',
    path: cacheKey
  });

  const {
    cacheResponse: _cacheResponse,
    timeoutMs = isFormData
      ? MEDIA_UPLOAD_TIMEOUT_MS
      : DEFAULT_REQUEST_TIMEOUT_MS,
    fallbackGraceMs = FALLBACK_GRACE_MS,
    signal: externalSignal,
    ...fetchOptions
  } = options;

  // Let the browser generate the multipart boundary.
  if (isFormData) {
    headers.delete('Content-Type');
  } else if (
    options.body &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  const returnSaved = (reason) => {
    const saved = cacheEligible
      ? readApiSnapshot(cacheKey)
      : null;

    if (!saved) return null;

    publishStatus({
      type: 'snapshot',
      path: cacheKey,
      cachedAt: saved.savedAt,
      reason:
        reason || 'The service could not be reached.'
    });

    return saved.payload;
  };

  const controller = new AbortController();

  const onExternalAbort = () =>
    controller.abort(externalSignal?.reason);

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener(
        'abort',
        onExternalAbort,
        { once: true }
      );
    }
  }

  const liveRetryWindowMs = cacheEligible
    ? fallbackGraceMs
    : 0;

  const effectiveTimeoutMs = Math.max(
    timeoutMs,
    liveRetryWindowMs + 5_000
  );

  const timeoutId = globalThis.setTimeout(
    () =>
      controller.abort(
        new DOMException(
          'Request timed out',
          'TimeoutError'
        )
      ),
    effectiveTimeoutMs
  );

  // Never automatically replay uploads or mutations.
  const retryable =
    cacheEligible &&
    ['GET', 'HEAD', 'OPTIONS'].includes(method);

  const availabilityStatus = (status) =>
    status >= 500 ||
    status === 408 ||
    status === 429;

  const retryDelay = (milliseconds) =>
    new Promise((resolve, reject) => {
      const finish = () => {
        controller.signal.removeEventListener(
          'abort',
          abort
        );

        resolve();
      };

      const timer = globalThis.setTimeout(
        finish,
        milliseconds
      );

      const abort = () => {
        globalThis.clearTimeout(timer);

        reject(
          controller.signal.reason ||
          new Error('Request cancelled')
        );
      };

      if (controller.signal.aborted) {
        abort();
      } else {
        controller.signal.addEventListener(
          'abort',
          abort,
          { once: true }
        );
      }
    });

  let response;
  let payload;
  let lastTransportError = null;
  let attempt = 0;

  const fallbackDeadline =
    requestStartedAt + liveRetryWindowMs;

  try {
    while (!controller.signal.aborted) {
      if (
        retryable &&
        attempt > 0 &&
        Date.now() >= fallbackDeadline
      ) {
        break;
      }

      const attemptController =
        new AbortController();

      const relayAbort = () =>
        attemptController.abort(
          controller.signal.reason
        );

      controller.signal.addEventListener(
        'abort',
        relayAbort,
        { once: true }
      );

      // Short attempt timeouts apply only to
      // retryable read requests.
      const remainingLiveWindow = retryable
        ? Math.max(
            250,
            fallbackDeadline - Date.now()
          )
        : timeoutMs;

      const attemptTimeout = retryable
        ? Math.max(
            250,
            Math.min(
              ATTEMPT_TIMEOUT_MS,
              remainingLiveWindow
            )
          )
        : timeoutMs;

      const attemptTimeoutId =
        globalThis.setTimeout(
          () =>
            attemptController.abort(
              new DOMException(
                'Connection attempt timed out',
                'TimeoutError'
              )
            ),
          attemptTimeout
        );

      try {
        response = undefined;
        payload = undefined;

        const currentResponse = await fetch(
          `${API_BASE_URL}${path}`,
          {
            ...fetchOptions,
            headers,
            signal: attemptController.signal
          }
        );

        // Keep the timeout active until the response
        // body has also been received.
        const contentType =
          currentResponse.headers.get(
            'content-type'
          ) || '';

        const responseText =
          await currentResponse.text();

        if (
          contentType.includes('application/json')
        ) {
          try {
            payload = responseText
              ? JSON.parse(responseText)
              : null;
          } catch {
            payload = null;
          }
        } else {
          payload = responseText;
        }

        response = currentResponse;
        lastTransportError = null;

      } catch (error) {
        response = undefined;

        if (controller.signal.aborted) {
          throw error;
        }

        lastTransportError = error;

      } finally {
        globalThis.clearTimeout(
          attemptTimeoutId
        );

        controller.signal.removeEventListener(
          'abort',
          relayAbort
        );
      }

      if (
        response &&
        !(
          retryable &&
          availabilityStatus(response.status)
        )
      ) {
        break;
      }

      if (
        !retryable ||
        Date.now() >= fallbackDeadline
      ) {
        break;
      }

      const remaining =
        fallbackDeadline - Date.now();

      if (remaining <= 0) break;

      const delay = Math.min(
        1_500 * Math.min(2 ** attempt, 4),
        remaining
      );

      attempt += 1;

      await retryDelay(delay);

      response = undefined;
    }

    if (controller.signal.aborted) {
      throw (
        controller.signal.reason ||
        new Error('Request cancelled')
      );
    }

  } catch (error) {
    const isExternalAbort = Boolean(
      externalSignal?.aborted
    );

    const timedOut =
      !isExternalAbort &&
      (
        controller.signal.reason?.name ===
          'TimeoutError' ||
        error?.name === 'TimeoutError'
      );

    const reason = timedOut
      ? `The service did not respond within ${Math.round(
          effectiveTimeoutMs / 1000
        )} seconds.`
      : 'The service could not be reached.';

    if (!isExternalAbort && cacheEligible) {
      await waitForFallbackGrace(
        requestStartedAt,
        fallbackGraceMs
      );
    }

    const saved = isExternalAbort
      ? null
      : returnSaved(reason);

    if (saved !== null) return saved;

    if (!isExternalAbort) {
      publishStatus({
        type: 'offline',
        path: cacheKey,
        reason
      });
    }

    let message;

    if (isExternalAbort) {
      message = 'The request was cancelled.';
    } else if (timedOut && isFormData) {
      message =
        'Media analysis took too long. Please try a shorter or smaller video.';
    } else if (timedOut) {
      message = reason;
    } else {
      message =
        'We could not refresh this information. Please check your connection and retry.';
    }

    throw new ApiError(
      message,
      0,
      error || lastTransportError
    );

  } finally {
    globalThis.clearTimeout(timeoutId);

    externalSignal?.removeEventListener?.(
      'abort',
      onExternalAbort
    );
  }

  if (
    !response ||
    availabilityStatus(response.status)
  ) {
    const reason = response
      ? `The service returned ${response.status}.`
      : 'The service could not be reached.';

    if (cacheEligible) {
      await waitForFallbackGrace(
        requestStartedAt,
        fallbackGraceMs
      );
    }

    const saved = returnSaved(reason);

    if (saved !== null) return saved;

    publishStatus({
      type: 'offline',
      path: cacheKey,
      reason
    });

    const serverDetail =
      typeof payload?.detail === 'string'
        ? payload.detail
        : null;

    let message =
      serverDetail ||
      lastTransportError?.message ||
      reason;

    if (isFormData) {
      if (response?.status === 504) {
        message =
          'Video processing exceeded the server timeout. Try a shorter video.';
      } else if (response?.status === 502) {
        message =
          'The analysis service is temporarily unavailable. Please retry shortly.';
      } else if (
        lastTransportError?.name ===
        'TimeoutError'
      ) {
        message =
          'Media analysis timed out. Please try a shorter video.';
      }
    }

    throw new ApiError(
      message,
      response?.status || 0,
      {
        cause: lastTransportError,
        payload
      }
    );
  }

  if (!response.ok) {
    let detail =
      typeof payload?.detail === 'string'
        ? payload.detail
        : Array.isArray(payload?.detail)
          ? payload.detail
              .map((item) => item.msg)
              .join(', ')
          : response.statusText;

    if (
      response.status === 413 &&
      isFormData
    ) {
      detail =
        'The uploaded file is too large. Videos must be 150 MB or smaller.';
    }

    if (
      response.status === 400 &&
      isFormData &&
      !payload?.detail
    ) {
      detail =
        'The media upload could not be completed. Please select the file again and retry.';
    }

    publishStatus({
      type: 'fresh',
      path: cacheKey
    });

    throw new ApiError(
      detail ||
        'This information could not be refreshed just now. Please retry.',
      response.status,
      { detail, payload }
    );
  }

  if (
    cacheEligible &&
    payload !== null &&
    typeof payload === 'object'
  ) {
    storeApiSnapshot(cacheKey, payload);
  }

  publishStatus({
    type: 'fresh',
    path: cacheKey
  });

  return payload;
}

export const api = {
  get: (path, options = {}) =>
    request(path, options),

  post: (path, body, options = {}) =>
    request(path, {
      ...options,
      method: 'POST',
      body:
        body === undefined
          ? undefined
          : JSON.stringify(body)
    }),

  patch: (path, body, options = {}) =>
    request(path, {
      ...options,
      method: 'PATCH',
      body:
        body === undefined
          ? undefined
          : JSON.stringify(body)
    }),

  postForm: (
    path,
    formData,
    options = {}
  ) =>
    request(path, {
      timeoutMs: MEDIA_UPLOAD_TIMEOUT_MS,
      ...options,
      method: 'POST',
      body: formData
    })
};

export const endpoints = {
  commandOverview:
    '/command-center/overview',

  clusters:
    '/command-center/clusters',

  sourceHealth:
    '/command-center/health/data-sources',

  citySummary: (days = 7) =>
    `/analytics/city-summary?days=${encodeURIComponent(days)}`,

  myMobility:
    '/analytics/my-mobility',

  trips:
    '/trips',

  junctions:
    '/traffic/junctions',

  aqi: (lat = 28.61, lon = 77.20) =>
    `/aqi/observations?latitude=${lat}&longitude=${lon}&radius_km=20&max_age_hours=24`,

  transitRoutes:
    '/transit/routes',

  transitStops: (search = '') =>
    `/transit/stops${
      search
        ? `?search=${encodeURIComponent(search)}`
        : ''
    }`,

  transitAlerts:
    '/transit/alerts?status=active',

  signalPlans:
    '/signals/plans'
};