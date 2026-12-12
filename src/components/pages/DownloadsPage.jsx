import { useEffect, useRef, useState } from 'react';
import Sidebar from '../common/Sidebar.jsx';
import { config } from '../config/config.js';
import { useLanguage } from '../context/useLanguage.js';

const SAMPLE_BYTES = 256 * 1024;
const SAMPLE_INTERVAL_MS = 5000;
const MAX_SAMPLES = 60;

function getSpeedTestUrl() {
  const baseUrl = config.apiBaseUrl.replace(/\/+$/, '');
  const url = new URL(`${baseUrl}/api/speed-test`);
  url.searchParams.set('bytes', String(SAMPLE_BYTES));
  url.searchParams.set('t', String(Date.now()));
  return url;
}

function SpeedChart({ samples, label }) {
  const width = 760;
  const height = 240;
  const left = 18;
  const right = width - 18;
  const top = 14;
  const bottom = height - 24;
  const maxSpeed = Math.max(10, ...samples.map(({ mbps }) => mbps));
  const points = samples.map(({ mbps }, index) => {
    const x = samples.length < 2
      ? right
      : left + (index / (samples.length - 1)) * (right - left);
    const y = bottom - (mbps / maxSpeed) * (bottom - top);
    return `${x},${y}`;
  });
  const line = points.join(' ');
  const area = points.length > 1 ? `${left},${bottom} ${line} ${right},${bottom}` : '';
  const lastPoint = points.at(-1)?.split(',').map(Number);

  return (
    <svg className="download-speed-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      {[0, 1, 2, 3].map((lineIndex) => {
        const y = top + (lineIndex / 3) * (bottom - top);
        return <line key={lineIndex} x1={left} x2={right} y1={y} y2={y} className="download-speed-chart__grid" />;
      })}
      {area && <polygon points={area} className="download-speed-chart__area" />}
      {points.length > 1 && <polyline points={line} className="download-speed-chart__line" />}
      {lastPoint && <circle cx={lastPoint[0]} cy={lastPoint[1]} r="4" className="download-speed-chart__point" />}
    </svg>
  );
}

export default function DownloadsPage() {
  const { t } = useLanguage();
  const [samples, setSamples] = useState([]);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState('');
  const runningRef = useRef(false);
  const controllerRef = useRef(null);
  const waitTimeoutRef = useRef(null);
  const waitResolveRef = useRef(null);

  const stopMonitoring = () => {
    runningRef.current = false;
    controllerRef.current?.abort();
    controllerRef.current = null;
    clearTimeout(waitTimeoutRef.current);
    waitResolveRef.current?.();
    waitResolveRef.current = null;
    setIsRunning(false);
  };

  const startMonitoring = async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setIsRunning(true);
    setError('');
    setSamples([]);

    while (runningRef.current) {
      const controller = new AbortController();
      controllerRef.current = controller;
      try {
        const startedAt = performance.now();
        const response = await fetch(getSpeedTestUrl(), {
          cache: 'no-store',
          credentials: 'omit',
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`Speed test returned HTTP ${response.status}`);
        const payload = await response.arrayBuffer();
        const elapsedMs = performance.now() - startedAt;
        if (runningRef.current) {
          const mbps = (payload.byteLength * 8) / (elapsedMs * 1000);
          setSamples((current) => [...current, { at: Date.now(), mbps }].slice(-MAX_SAMPLES));
        }
      } catch (requestError) {
        if (requestError.name !== 'AbortError' && runningRef.current) {
          setError(t('common.downloadSpeedError'));
          stopMonitoring();
        }
        break;
      } finally {
        if (controllerRef.current === controller) controllerRef.current = null;
      }

      if (runningRef.current) {
        await new Promise((resolve) => {
          waitResolveRef.current = resolve;
          waitTimeoutRef.current = setTimeout(() => {
            waitResolveRef.current = null;
            resolve();
          }, SAMPLE_INTERVAL_MS);
        });
        waitTimeoutRef.current = null;
      }
    }
  };

  useEffect(() => () => {
    runningRef.current = false;
    controllerRef.current?.abort();
    clearTimeout(waitTimeoutRef.current);
    waitResolveRef.current?.();
  }, []);

  const currentSpeed = samples.at(-1)?.mbps || 0;
  const averageSpeed = samples.length
    ? samples.reduce((total, sample) => total + sample.mbps, 0) / samples.length
    : 0;
  const maximumSpeed = samples.length ? Math.max(...samples.map(({ mbps }) => mbps)) : 0;

  return (
    <div className="with-sidebar">
      <Sidebar />
      <main className="download-manager">
        <h1 className="page-title">{t('common.downloadsManager')}</h1>
        <section className="download-speed-card" aria-labelledby="download-speed-title">
          <div className="download-speed-card__header">
            <div>
              <h2 id="download-speed-title">{t('common.downloadSpeedTitle')}</h2>
              <p>{isRunning ? t('common.downloadSpeedRunning') : t('common.downloadSpeedWaiting')}</p>
            </div>
            <button
              type="button"
              className={`btn ${isRunning ? 'btn-secondary' : 'btn-primary'}`}
              onClick={isRunning ? stopMonitoring : startMonitoring}
            >
              <i className={`fa-solid ${isRunning ? 'fa-stop' : 'fa-gauge-high'}`} />
              {' '}{isRunning ? t('common.downloadSpeedStop') : t('common.downloadSpeedStart')}
            </button>
          </div>

          <div className="download-speed-stats" aria-live="polite">
            <div>
              <span>{t('common.downloadSpeedCurrent')}</span>
              <strong>{currentSpeed.toFixed(2)} <small>Mbps</small></strong>
            </div>
            <div>
              <span>{t('common.downloadSpeedAverage')}</span>
              <strong>{averageSpeed.toFixed(2)} <small>Mbps</small></strong>
            </div>
            <div>
              <span>{t('common.downloadSpeedMaximum')}</span>
              <strong>{maximumSpeed.toFixed(2)} <small>Mbps</small></strong>
            </div>
            <div>
              <span>{t('common.downloadSpeedSamples')}</span>
              <strong>{samples.length}</strong>
            </div>
          </div>

          <SpeedChart samples={samples} label={t('common.downloadSpeedTitle')} />
          {error && <p className="download-speed-error" role="alert">{error}</p>}
          <p className="download-speed-hint">
            <i className="fa-solid fa-circle-info" /> {t('common.downloadSpeedHint')}
          </p>
        </section>

        <section className="download-empty-state">
          <i className="fa-solid fa-download" aria-hidden="true" />
          <p>{t('common.noActiveDownloads')}</p>
        </section>
      </main>
    </div>
  );
}
