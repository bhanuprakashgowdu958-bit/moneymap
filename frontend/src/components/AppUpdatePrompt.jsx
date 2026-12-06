import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import toast from 'react-hot-toast';
import { CheckCircle2, Download, RefreshCw, Sparkles, X } from 'lucide-react';
import {
  downloadNativeApkUpdate,
  getNativeStatus,
  installNativeApkUpdate,
  isNativeAndroid,
  onApkInstallState,
} from '../lib/nativeBridge';
import {
  applyOtaUpdate,
  checkOtaAvailability,
  downloadOtaBundle,
  notifyOtaAppReady,
  OTA_READY_EVENT,
  setStagedUpdateInfo,
  stageOtaForNextRestart,
} from '../lib/otaUpdater';

const RESUME_CHECK_COOLDOWN_MS = 60 * 1000;
const LAST_CHECK_KEY = 'moneymap_ota_last_check';
const LEGACY_DISMISSED_KEY = 'moneymap_ota_dismissed';
const DEFAULT_APK_URL =
  'https://github.com/bhanuprakashgowdu958-bit/moneymap/releases/latest/download/MoneyMap.apk';

function clearLegacySnooze() {
  try {
    localStorage.removeItem(LEGACY_DISMISSED_KEY);
  } catch {
    // Ignore storage errors
  }
}

function readLastCheckTime() {
  try {
    return Number(localStorage.getItem(LAST_CHECK_KEY) || 0);
  } catch {
    return 0;
  }
}

function saveLastCheckTime(ts) {
  try {
    localStorage.setItem(LAST_CHECK_KEY, String(ts));
  } catch {
    // Ignore storage quota errors
  }
}

function formatBytesMb(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function AppUpdatePrompt() {
  const location = useLocation();
  const [updateInfo, setUpdateInfo] = useState(null);
  // Flexible update phase:
  // 'idle' | 'downloading' | 'downloaded' | 'installing' | 'ready_to_restart'
  const [phase, setPhase] = useState('idle');
  const [downloadState, setDownloadState] = useState({
    percent: null,
    downloadedBytes: 0,
    totalBytes: 0,
  });
  const [dismissedVersion, setDismissedVersion] = useState('');

  const checkingRef = useRef(false);
  const awaitingInstallPermRef = useRef(false);
  const updateInfoRef = useRef(null);
  const phaseRef = useRef('idle');

  useEffect(() => {
    updateInfoRef.current = updateInfo;
  }, [updateInfo]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const handleProgress = useCallback((pct, payload) => {
    setDownloadState({
      percent: typeof pct === 'number' ? pct : -1,
      downloadedBytes: Number(payload?.downloadedBytes || 0),
      totalBytes: Number(payload?.totalBytes || 0),
    });
  }, []);

  const triggerApkInstall = useCallback(
    async (info) => {
      if (!info) return;
      const apkUrl = info.remote?.apkUrl || DEFAULT_APK_URL;
      const version = info.remote?.version || '';
      setPhase('installing');

      try {
        const res = await installNativeApkUpdate(apkUrl, handleProgress, version);
        if (res?.needsPermission) {
          awaitingInstallPermRef.current = true;
          setPhase('downloaded');
          toast('Allow "Install unknown apps" once — install will resume automatically!', {
            icon: '🔓',
            duration: 5000,
          });
          return;
        }
        if (res?.started) {
          if (res.mode === 'intent') {
            setPhase('downloaded');
          }
          // For 'session' mode, ApkInstallReceiver events update phase to confirming/installed/cancelled/failed
        }
      } catch (err) {
        setPhase('downloaded');
        const msg = err?.message || '';
        if (msg.toLowerCase().includes('not implemented') || msg.toLowerCase().includes('unimplemented')) {
          window.open(apkUrl, '_blank', 'noopener,noreferrer');
          return;
        }
        toast.error(msg || 'Could not start installer. Tap Install to try again.');
      }
    },
    [handleProgress]
  );

  const startFlexibleApkUpdate = useCallback(
    async (info) => {
      if (!info || phaseRef.current === 'downloading' || phaseRef.current === 'installing') {
        return;
      }
      const apkUrl = info.remote?.apkUrl || DEFAULT_APK_URL;
      const version = info.remote?.version || '';

      setPhase('downloading');
      setDownloadState({ percent: 0, downloadedBytes: 0, totalBytes: 0 });

      try {
        await downloadNativeApkUpdate(apkUrl, version, handleProgress);
        setPhase('downloaded');
        await triggerApkInstall(info);
      } catch (err) {
        setPhase('idle');
        setDownloadState({ percent: null, downloadedBytes: 0, totalBytes: 0 });
        const msg = err?.message || '';
        if (msg.toLowerCase().includes('not implemented') || msg.toLowerCase().includes('unimplemented')) {
          window.open(apkUrl, '_blank', 'noopener,noreferrer');
          return;
        }
        toast.error(msg || 'Update download failed. Please try again.');
      }
    },
    [handleProgress, triggerApkInstall]
  );

  useEffect(() => {
    if (!isNativeAndroid()) return undefined;

    // Confirm current bundle booted cleanly BEFORE any network requests
    notifyOtaAppReady();
    clearLegacySnooze();

    let cancelled = false;
    let retryTimer = null;
    let retryAttempt = 0;
    const RETRY_DELAYS_MS = [3000, 8000];

    const prepareOtaQuietly = async (result) => {
      const remoteVer = result.remote?.version || '';
      try {
        const bundle = result.bundle?.id
          ? result.bundle
          : await downloadOtaBundle(result.remote);
        if (cancelled || !bundle?.id) return;

        // Stage immediately so even if the user ignores the bar and exits,
        // Play-Store-style auto-update applies silently on next background/launch.
        await stageOtaForNextRestart(bundle.id);
        if (cancelled) return;

        const prepared = { ...result, bundle };
        setStagedUpdateInfo(prepared);
        setUpdateInfo((prev) => {
          if (prev?.status === 'native_required') return prev;
          return prepared;
        });
        setPhase((prev) => (prev === 'downloading' || prev === 'installing' ? prev : 'ready_to_restart'));

        if (result.remote?.forceUpdate) {
          setDismissedVersion('');
        }
      } catch {
        // Silent background retry next resume; never disturb the user on transient OTA download failure
        if (!cancelled && updateInfoRef.current?.remote?.version === remoteVer) {
          setPhase('idle');
        }
      }
    };

    const runUpdateCheck = async (forceImmediate = false) => {
      const now = Date.now();
      const lastCheck = readLastCheckTime();
      if (checkingRef.current) return;
      if (!forceImmediate && now - lastCheck < RESUME_CHECK_COOLDOWN_MS) return;

      checkingRef.current = true;
      try {
        const result = await checkOtaAvailability();
        if (cancelled) return;
        retryAttempt = 0;
        saveLastCheckTime(now);

        if (result.status === 'ready') {
          await prepareOtaQuietly(result);
        } else if (result.status === 'native_required') {
          if (result.remote?.forceUpdate) {
            setDismissedVersion('');
          }
          setUpdateInfo((prev) => {
            if (prev?.remote?.version === result.remote?.version && prev?.status === 'native_required') {
              return prev;
            }
            return result;
          });
          setPhase((prev) => (prev === 'idle' || prev === 'ready_to_restart' ? 'idle' : prev));
        }
      } catch {
        if (!cancelled && retryAttempt < RETRY_DELAYS_MS.length) {
          const delay = RETRY_DELAYS_MS[retryAttempt++];
          clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            if (!cancelled) runUpdateCheck(true);
          }, delay);
        }
      } finally {
        checkingRef.current = false;
      }
    };

    runUpdateCheck(true);

    const handleResumeCheck = async () => {
      if (awaitingInstallPermRef.current && updateInfoRef.current) {
        try {
          const st = await getNativeStatus();
          if (st?.canRequestPackageInstalls) {
            awaitingInstallPermRef.current = false;
            triggerApkInstall(updateInfoRef.current);
            return;
          }
        } catch {
          // User can tap Install manually
        }
      }

      if (phaseRef.current === 'installing') {
        setTimeout(() => {
          if (!cancelled && phaseRef.current === 'installing') {
            setPhase('downloaded');
          }
        }, 1500);
      }

      runUpdateCheck(false);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleResumeCheck();
      }
    };

    const handleOnline = () => {
      if (!updateInfoRef.current) {
        runUpdateCheck(true);
      }
    };

    const handleManualTrigger = (e) => {
      const result = e.detail;
      if (!result) return;
      if (result.status === 'ready') {
        setDismissedVersion('');
        if (result.bundle?.id) {
          setStagedUpdateInfo(result);
          setUpdateInfo(result);
          setPhase('ready_to_restart');
        } else {
          prepareOtaQuietly(result);
        }
      } else if (result.status === 'native_required') {
        setDismissedVersion('');
        setUpdateInfo(result);
        if (phaseRef.current === 'downloaded') {
          triggerApkInstall(result);
        } else {
          startFlexibleApkUpdate(result);
        }
      }
    };

    let removeInstallListener = () => {};
    onApkInstallState((evt) => {
      if (cancelled || !evt?.state) return;
      if (evt.state === 'installing' || evt.state === 'confirming') {
        setPhase('installing');
      } else if (evt.state === 'cancelled') {
        setPhase('downloaded');
      } else if (evt.state === 'failed') {
        setPhase('downloaded');
        toast.error(evt.message || 'Install did not complete. Tap Install to retry.');
      } else if (evt.state === 'installed') {
        setPhase('idle');
        setUpdateInfo(null);
      }
    }).then((unsub) => {
      removeInstallListener = unsub;
    });

    document.addEventListener('visibilitychange', handleVisibility);
    document.addEventListener('resume', handleResumeCheck);
    window.addEventListener('online', handleOnline);
    window.addEventListener(OTA_READY_EVENT, handleManualTrigger);

    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      removeInstallListener();
      document.removeEventListener('visibilitychange', handleVisibility);
      document.removeEventListener('resume', handleResumeCheck);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener(OTA_READY_EVENT, handleManualTrigger);
    };
  }, [startFlexibleApkUpdate, triggerApkInstall]);

  if (!updateInfo) return null;

  // For silent OTA updates, never show anything until the bundle is actually downloaded & staged
  if (updateInfo.status === 'ready' && phase !== 'ready_to_restart' && phase !== 'installing') {
    return null;
  }

  const remoteVersion = updateInfo.remote?.version || '';
  const isForce = Boolean(updateInfo.remote?.forceUpdate);
  if (!isForce && dismissedVersion && dismissedVersion === remoteVersion) {
    return null;
  }

  const handleDismiss = () => {
    awaitingInstallPermRef.current = false;
    if (updateInfo?.status === 'ready' && updateInfo.bundle?.id) {
      stageOtaForNextRestart(updateInfo.bundle.id);
    }
    setDismissedVersion(remoteVersion);
  };

  const handleRestartOta = async () => {
    if (updateInfo.status !== 'ready' || !updateInfo.remote) return;
    setPhase('installing');
    try {
      const bundle = updateInfo.bundle?.id
        ? updateInfo.bundle
        : await downloadOtaBundle(updateInfo.remote);
      if (!bundle?.id) {
        throw new Error('Update package could not be prepared.');
      }
      await applyOtaUpdate(bundle.id);
    } catch (err) {
      setPhase('ready_to_restart');
      toast.error(err?.message || 'Could not apply update. Please try again.');
    }
  };

  const isAuthScreen = location.pathname === '/login' || location.pathname === '/register';
  const bottomOffsetClass = isAuthScreen
    ? 'bottom-[max(1rem,env(safe-area-inset-bottom))]'
    : 'bottom-[calc(5.75rem+env(safe-area-inset-bottom))] lg:bottom-6';

  const progressPct = downloadState.percent;
  const downloadedMb = formatBytesMb(downloadState.downloadedBytes);
  const totalMb = formatBytesMb(downloadState.totalBytes);
  const sizeLabel =
    downloadedMb && totalMb
      ? `${downloadedMb} / ${totalMb}`
      : downloadedMb
        ? `${downloadedMb} downloaded`
        : '';

  // Immediate blocking sheet ONLY when explicitly forced via OTA_FORCE_UPDATE=true
  if (isForce) {
    return (
      <div
        className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-900/55 backdrop-blur-sm px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ota-update-title"
      >
        <div className="w-full max-w-sm bg-white rounded-3xl shadow-2xl border border-gray-100 p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center flex-shrink-0">
              {updateInfo.status === 'ready' ? (
                <Sparkles className="w-5 h-5" />
              ) : (
                <Download className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 id="ota-update-title" className="text-base font-bold text-gray-900">
                  {updateInfo.status === 'ready' ? 'Update ready' : 'Update required'}
                </h3>
                {remoteVersion && (
                  <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded-md bg-gray-100 text-gray-600">
                    {remoteVersion}
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-500 mt-1 leading-relaxed">
                {updateInfo.remote?.notes ||
                  (updateInfo.status === 'ready'
                    ? 'A required MoneyMap update is downloaded and ready to restart.'
                    : 'A required MoneyMap app update is available. Tap Update to download and install.')}
              </p>
            </div>
          </div>

          {updateInfo.status === 'native_required' && phase === 'downloading' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-emerald-700 font-semibold">
                <span>Downloading update… {sizeLabel}</span>
                <span className="tabular-nums">
                  {progressPct !== null && progressPct >= 0 ? `${progressPct}%` : ''}
                </span>
              </div>
              <div className="w-full h-2 bg-emerald-100 rounded-full overflow-hidden">
                <div
                  className={`h-full bg-emerald-600 transition-all duration-200 rounded-full ${
                    progressPct === null || progressPct < 0 ? 'w-1/2 animate-pulse' : ''
                  }`}
                  style={
                    progressPct !== null && progressPct >= 0
                      ? { width: `${Math.max(6, progressPct)}%` }
                      : undefined
                  }
                />
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={phase === 'downloading' || phase === 'installing'}
            onClick={() => {
              if (updateInfo.status === 'ready') {
                handleRestartOta();
              } else if (phase === 'downloaded') {
                triggerApkInstall(updateInfo);
              } else {
                startFlexibleApkUpdate(updateInfo);
              }
            }}
            className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-70 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition-colors"
          >
            {phase === 'downloading' ? (
              <>
                <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                Downloading {progressPct !== null && progressPct >= 0 ? `${progressPct}%` : '...'}
              </>
            ) : phase === 'installing' ? (
              <>
                <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                {updateInfo.status === 'ready' ? 'Restarting...' : 'Installing...'}
              </>
            ) : updateInfo.status === 'ready' ? (
              'Restart to update'
            ) : phase === 'downloaded' ? (
              'Install now'
            ) : (
              'Update now'
            )}
          </button>
        </div>
      </div>
    );
  }

  // Play Store Flexible Update floating bar (non-blocking — user can keep using the app)
  const isOtaReady = updateInfo.status === 'ready';
  const isDownloading = !isOtaReady && phase === 'downloading';
  const isDownloaded = !isOtaReady && phase === 'downloaded';
  const isInstalling = phase === 'installing';

  const titleText = isOtaReady
    ? 'Update ready'
    : isDownloading
      ? `Downloading update${progressPct !== null && progressPct >= 0 ? ` · ${progressPct}%` : '…'}`
      : isDownloaded
        ? 'Update downloaded'
        : isInstalling
          ? 'Installing update…'
          : 'App update available';

  const subtitleText = isOtaReady
    ? updateInfo.remote?.notes || 'Restart now or auto-updates on exit'
    : isDownloading
      ? sizeLabel || 'Downloading in background…'
      : isDownloaded
        ? 'Tap Install to finish updating'
        : isInstalling
          ? 'Confirm system prompt to finish'
          : updateInfo.remote?.notes || 'Downloads in background while you use MoneyMap';

  return (
    <div
      className={`fixed z-50 left-3 right-3 lg:left-auto lg:right-6 lg:w-[390px] ${bottomOffsetClass} pointer-events-none`}
      role="status"
      aria-live="polite"
    >
      <div className="pointer-events-auto bg-slate-900/95 backdrop-blur-md text-white rounded-2xl shadow-2xl border border-slate-700/70 px-3.5 py-3 overflow-hidden">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center flex-shrink-0">
            {isOtaReady || isDownloaded ? (
              <CheckCircle2 className="w-5 h-5" />
            ) : isDownloading || isInstalling ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-white truncate">{titleText}</p>
            <p className="text-[11px] text-slate-300 truncate mt-0.5">{subtitleText}</p>
          </div>

          {!isDownloading && (
            <button
              type="button"
              disabled={isInstalling}
              onClick={() => {
                if (isOtaReady) {
                  handleRestartOta();
                } else if (isDownloaded) {
                  triggerApkInstall(updateInfo);
                } else {
                  startFlexibleApkUpdate(updateInfo);
                }
              }}
              className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-95 disabled:opacity-60 text-slate-950 font-bold text-xs whitespace-nowrap transition-all"
            >
              {isOtaReady
                ? isInstalling
                  ? 'Restarting…'
                  : 'Restart'
                : isDownloaded
                  ? 'Install'
                  : isInstalling
                    ? 'Installing…'
                    : 'Update'}
            </button>
          )}

          {!isInstalling && (
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss update notification"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors flex-shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {isDownloading && (
          <div className="mt-2.5 w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
            <div
              className={`h-full bg-emerald-400 transition-all duration-200 rounded-full ${
                progressPct === null || progressPct < 0 ? 'w-1/2 animate-pulse' : ''
              }`}
              style={
                progressPct !== null && progressPct >= 0
                  ? { width: `${Math.max(4, progressPct)}%` }
                  : undefined
              }
            />
          </div>
        )}
      </div>
    </div>
  );
}
