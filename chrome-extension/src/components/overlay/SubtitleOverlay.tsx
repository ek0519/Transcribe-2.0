import { useEffect, useRef, useState } from 'preact/hooks';
import { getMessages } from '../../lib/i18n/messages';
import {
  copyToClipboard,
  formatBilingualAll,
  formatSegmentText,
  formatSourceAll,
  formatTranslatedAll,
} from '../../lib/subtitles/copy';
import {
  clampOverlayDimensions,
  clampOverlayPosition,
  computeResizedBounds,
  type OverlayRect,
  type ResizeEdge,
} from '../../lib/subtitles/resize';
import {
  nextStickyAutoScrollState,
  scrollToBottom,
} from '../../lib/subtitles/scroll';
import type { SubtitleState } from '../../lib/subtitles/store';
import type { CaptureSessionState, ExtensionSettings, SubtitleItem } from '../../types/protocol';
import {
  CopyIcon,
  SplitLayoutIcon,
  StackedLayoutIcon,
} from '../subtitles/SubtitleIcons';

interface SubtitleOverlayProps {
  session: CaptureSessionState;
  settings: ExtensionSettings;
  subtitles: SubtitleState;
  onUpdateSettings: (patch: Partial<ExtensionSettings>) => void;
  onClear: () => void;
  onStopCapture: () => void;
}

const RESIZE_EDGES: ReadonlyArray<{ edge: ResizeEdge; label: string }> = [
  { edge: 'n', label: 'Resize top edge' },
  { edge: 's', label: 'Resize bottom edge' },
  { edge: 'e', label: 'Resize right edge' },
  { edge: 'w', label: 'Resize left edge' },
  { edge: 'ne', label: 'Resize top-right corner' },
  { edge: 'nw', label: 'Resize top-left corner' },
  { edge: 'se', label: 'Resize bottom-right corner' },
  { edge: 'sw', label: 'Resize bottom-left corner' },
];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(15, 17, 23, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some(Number.isNaN)) return `rgba(15, 17, 23, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function SubtitleRow({
  item,
  displayMode,
  translateEnabled,
  subtitleLayout,
  fontSize,
  sourceTextColor,
  translatedTextColor,
  copyLabel,
  copiedLabel,
  isCopied,
  onCopy,
  isHero,
}: {
  item: SubtitleItem;
  displayMode: ExtensionSettings['displayMode'];
  translateEnabled: boolean;
  subtitleLayout: ExtensionSettings['subtitleLayout'];
  fontSize: number;
  sourceTextColor: string;
  translatedTextColor: string;
  copyLabel: string;
  copiedLabel: string;
  isCopied: boolean;
  onCopy: () => void;
  isHero: boolean;
}) {
  const showSource =
    !translateEnabled || displayMode === 'bilingual' || !item.translatedText;
  const showTranslation = translateEnabled && Boolean(item.translatedText);
  const isSplit = subtitleLayout === 'split' && showSource && showTranslation;

  const enSize = isHero ? fontSize + 2 : Math.max(14, fontSize);
  const zhSize = isHero
    ? Math.max(16, fontSize)
    : Math.max(14, fontSize - 2);

  return (
    <div
      class={`mt-line ${item.isFinal ? 'mt-final' : 'mt-partial'} ${
        isHero ? 'mt-hero' : 'mt-history'
      } ${isSplit ? 'mt-split' : ''}`}
      style={
        isHero
          ? {
              background: hexToRgba(sourceTextColor, 0.08),
              borderColor: hexToRgba(sourceTextColor, 0.24),
            }
          : undefined
      }
    >
      {showSource && (
        <div
          class="mt-source"
          style={{ fontSize: `${enSize}px`, color: sourceTextColor }}
        >
          {item.sourceText}
          {!item.isFinal && <span class="mt-caret" aria-hidden="true" />}
        </div>
      )}
      {showTranslation && (
        <div
          class="mt-translated"
          style={{ fontSize: `${zhSize}px`, color: translatedTextColor }}
        >
          {item.translatedText}
        </div>
      )}
      <button
        type="button"
        class={`mt-row-copy ${isCopied ? 'copied' : ''}`}
        title={copyLabel}
        onClick={onCopy}
      >
        <CopyIcon />
        {isCopied && <span>{copiedLabel}</span>}
      </button>
    </div>
  );
}

export function SubtitleOverlay({
  session,
  settings,
  subtitles,
  onUpdateSettings,
  onClear,
  onStopCapture,
}: SubtitleOverlayProps) {
  const isCapturing = session.status === 'capturing' || session.status === 'starting';
  const hasContent = subtitles.finals.length > 0 || subtitles.partial !== null;
  const effectiveLayout = settings.translateEnabled ? settings.subtitleLayout : 'stacked';
  const allItems = subtitles.partial
    ? [...subtitles.finals, subtitles.partial]
    : subtitles.finals;
  const t = getMessages(settings.uiLocale);

  const boxRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const handleCopy = async (text: string, key: string) => {
    const ok = await copyToClipboard(text);
    if (!ok) return;
    setCopiedId(key);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedId(null);
    }, 1400);
  };
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
  const [liveSize, setLiveSize] = useState<{ width: number; height: number } | null>(null);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  const dragStateRef = useRef<{
    startX: number;
    startY: number;
    originLeft: number;
    originTop: number;
  } | null>(null);

  const resizeStateRef = useRef<{
    edge: ResizeEdge;
    startX: number;
    startY: number;
    originRect: OverlayRect;
  } | null>(null);
  const latestLiveSizeRef = useRef<{ width: number; height: number } | null>(null);
  const onUpdateSettingsRef = useRef(onUpdateSettings);
  onUpdateSettingsRef.current = onUpdateSettings;

  useEffect(() => {
    const onWindowResize = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setViewport({ width: vw, height: vh });
      setCoords((prev) => {
        if (!prev || !boxRef.current) return prev;
        const rect = boxRef.current.getBoundingClientRect();
        return clampOverlayPosition(prev.left, prev.top, rect.width, rect.height, vw, vh);
      });
    };

    const onPointerMove = (e: PointerEvent) => {
      const resize = resizeStateRef.current;
      if (resize) {
        const nextRect = computeResizedBounds({
          edge: resize.edge,
          startX: resize.startX,
          startY: resize.startY,
          currentX: e.clientX,
          currentY: e.clientY,
          originRect: resize.originRect,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
        });
        const nextSize = { width: nextRect.width, height: nextRect.height };
        latestLiveSizeRef.current = nextSize;
        setLiveSize(nextSize);
        setCoords({ left: nextRect.left, top: nextRect.top });
        return;
      }

      const drag = dragStateRef.current;
      const el = boxRef.current;
      if (!drag || !el) return;

      const rect = el.getBoundingClientRect();
      const clamped = clampOverlayPosition(
        drag.originLeft + (e.clientX - drag.startX),
        drag.originTop + (e.clientY - drag.startY),
        rect.width,
        rect.height,
        window.innerWidth,
        window.innerHeight,
      );
      setCoords(clamped);
    };

    const onPointerUp = () => {
      dragStateRef.current = null;
      if (resizeStateRef.current) {
        resizeStateRef.current = null;
        const finalSize = latestLiveSizeRef.current;
        latestLiveSizeRef.current = null;
        setLiveSize(null);
        if (finalSize) {
          onUpdateSettingsRef.current({
            overlayWidth: Math.round(finalSize.width),
            overlayHeight: Math.round(finalSize.height),
          });
        }
      }
    };

    window.addEventListener('resize', onWindowResize);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('resize', onWindowResize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const clampedPersisted = clampOverlayDimensions(
    settings.overlayWidth,
    settings.overlayHeight,
    viewport.width,
    viewport.height,
  );
  const activeWidth = liveSize?.width ?? clampedPersisted.width;
  const activeHeight = liveSize?.height ?? clampedPersisted.height;

  useEffect(() => {
    if (!autoScroll || !settings.overlayVisible) return;
    const body = bodyRef.current;
    if (body) {
      scrollToBottom(body);
    }
  }, [
    autoScroll,
    subtitles.finals,
    subtitles.partial,
    settings.fontSize,
    settings.displayMode,
    settings.overlayVisible,
    activeWidth,
    activeHeight,
  ]);

  if (!isCapturing && !hasContent) {
    return null;
  }

  if (!settings.overlayVisible) {
    if (!isCapturing) return null;
    return (
      <div class="mt-hidden-pill-wrap">
        <button
          type="button"
          class="mt-hidden-pill"
          onClick={() => onUpdateSettings({ overlayVisible: true })}
        >
          ● Subtitles hidden · Show
        </button>
      </div>
    );
  }

  const startDrag = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const el = boxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    dragStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      originLeft: rect.left,
      originTop: rect.top,
    };
  };

  const startResize = (edge: ResizeEdge, e: PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const el = boxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const originRect: OverlayRect = {
      left: coords?.left ?? rect.left,
      top: coords?.top ?? rect.top,
      width: activeWidth ?? rect.width,
      height: activeHeight ?? rect.height,
    };
    resizeStateRef.current = {
      edge,
      startX: e.clientX,
      startY: e.clientY,
      originRect,
    };
    latestLiveSizeRef.current = {
      width: originRect.width,
      height: originRect.height,
    };
    setCoords({ left: originRect.left, top: originRect.top });
  };

  const resetOverlaySize = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    latestLiveSizeRef.current = null;
    setLiveSize(null);
    setCoords(null);
    onUpdateSettings({ overlayWidth: null, overlayHeight: null });
  };

  const handleBodyScroll = () => {
    const body = bodyRef.current;
    if (!body) return;
    const next = nextStickyAutoScrollState(autoScroll, body);
    if (next !== autoScroll) {
      setAutoScroll(next);
    }
  };

  const handleJumpToLatest = () => {
    setAutoScroll(true);
    if (bodyRef.current) {
      scrollToBottom(bodyRef.current);
    }
  };

  const handleClear = () => {
    setAutoScroll(true);
    onClear();
  };

  const styleObj: Record<string, string> = {
    background: hexToRgba(settings.subtitleBgColor, 0.86),
  };
  if (coords) {
    styleObj.left = `${coords.left}px`;
    styleObj.top = `${coords.top}px`;
    styleObj.transform = 'none';
    styleObj.bottom = 'auto';
  }
  if (activeWidth !== null) {
    styleObj.width = `${activeWidth}px`;
  }
  if (activeHeight !== null) {
    styleObj.height = `${activeHeight}px`;
  }

  return (
    <div
      ref={boxRef}
      class={`mt-overlay-box ${activeHeight !== null ? 'mt-custom-height' : ''}`}
      style={Object.keys(styleObj).length > 0 ? styleObj : undefined}
      role="region"
      aria-label="MacTranscribe Live Subtitles"
    >
      {RESIZE_EDGES.map(({ edge, label }) => (
        <div
          key={edge}
          class={`mt-resize-handle mt-resize-${edge}`}
          role="separator"
          aria-label={label}
          title={edge === 'se' ? 'Drag to resize · Double-click to reset size' : undefined}
          onPointerDown={(e) => startResize(edge, e)}
          onDblClick={resetOverlaySize}
        >
          {edge === 'se' && <span class="mt-resize-grip" aria-hidden="true" />}
        </div>
      ))}

      <div class="mt-toolbar" onPointerDown={startDrag}>
        <div class="mt-drag-handle">
          <span class="mt-grip" aria-hidden="true">⋮⋮</span>
          <span class={`mt-dot ${isCapturing ? 'live' : ''}`} />
          <span class="mt-brand">Transcribe 2.0</span>
          {session.serverStatusText && isCapturing && (
            <span class="mt-status-text">{session.serverStatusText}</span>
          )}
        </div>

        <div class="mt-controls">
          <div class="mt-icon-seg" role="group">
            <button
              type="button"
              class={`mt-icon-btn ${effectiveLayout === 'stacked' ? 'active' : ''}`}
              title={t.layoutStackedTitle}
              onClick={() => onUpdateSettings({ subtitleLayout: 'stacked' })}
            >
              <StackedLayoutIcon />
            </button>
            <button
              type="button"
              class={`mt-icon-btn ${effectiveLayout === 'split' ? 'active' : ''}`}
              disabled={!settings.translateEnabled}
              title={
                settings.translateEnabled ? t.layoutSplitTitle : t.splitDisabledTitle
              }
              onClick={() => {
                if (!settings.translateEnabled) return;
                onUpdateSettings({ subtitleLayout: 'split' });
              }}
            >
              <SplitLayoutIcon />
            </button>
          </div>
          {hasContent && (
            <button
              type="button"
              class={`mt-ctrl-btn mt-copy-btn ${copiedId === 'all' ? 'copied' : ''}`}
              title={t.copyAllBilingual}
              onClick={() => void handleCopy(formatBilingualAll(allItems), 'all')}
            >
              <CopyIcon />
              <span>{copiedId === 'all' ? t.copiedLabel : t.copyAllBilingual}</span>
            </button>
          )}
          <button
            type="button"
            class="mt-ctrl-btn"
            title="Toggle Bilingual / Translated Only"
            onClick={() =>
              onUpdateSettings({
                displayMode:
                  settings.displayMode === 'bilingual' ? 'translated-only' : 'bilingual',
              })
            }
          >
            {settings.displayMode === 'bilingual' ? 'Bi' : 'Tr'}
          </button>
          <button
            type="button"
            class="mt-ctrl-btn"
            title="Decrease subtitle font size"
            onClick={() =>
              onUpdateSettings({ fontSize: Math.max(12, settings.fontSize - 2) })
            }
          >
            A-
          </button>
          <button
            type="button"
            class="mt-ctrl-btn"
            title="Increase subtitle font size"
            onClick={() =>
              onUpdateSettings({ fontSize: Math.min(36, settings.fontSize + 2) })
            }
          >
            A+
          </button>
          <button
            type="button"
            class="mt-ctrl-btn"
            title="Clear subtitles"
            onClick={handleClear}
          >
            Clear
          </button>
          {isCapturing && (
            <button
              type="button"
              class="mt-ctrl-btn mt-stop"
              title="Stop tab capture"
              onClick={onStopCapture}
            >
              Stop
            </button>
          )}
          <button
            type="button"
            class="mt-ctrl-btn"
            title="Hide subtitle overlay"
            onClick={() => onUpdateSettings({ overlayVisible: false })}
          >
            ✕
          </button>
        </div>
      </div>

      <div class="mt-body-wrap">
        {effectiveLayout === 'split' &&
          settings.displayMode === 'bilingual' && (
            <div class="mt-col-headers">
              <div class="mt-col-head-cell">
                <span>{t.sourceColLabel}</span>
                {hasContent && (
                  <button
                    type="button"
                    class={`mt-ctrl-btn mt-copy-btn ${copiedId === 'all-en' ? 'copied' : ''}`}
                    onClick={() => void handleCopy(formatSourceAll(allItems), 'all-en')}
                  >
                    <CopyIcon />
                    <span>{copiedId === 'all-en' ? t.copiedLabel : t.copyAllSource}</span>
                  </button>
                )}
              </div>
              <div class="mt-col-head-cell">
                <span>{t.translatedColLabel}</span>
                {hasContent && (
                  <button
                    type="button"
                    class={`mt-ctrl-btn mt-copy-btn ${copiedId === 'all-zh' ? 'copied' : ''}`}
                    onClick={() =>
                      void handleCopy(formatTranslatedAll(allItems), 'all-zh')
                    }
                  >
                    <CopyIcon />
                    <span>
                      {copiedId === 'all-zh' ? t.copiedLabel : t.copyAllTranslated}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}
        <div ref={bodyRef} class="mt-body" onScroll={handleBodyScroll}>
          {session.error && <div class="mt-error">{session.error}</div>}
          {!hasContent && isCapturing && !session.error && (
            <div class="mt-placeholder">{t.listeningPlaceholder}</div>
          )}
          {subtitles.finals.map((item, idx) => (
            <SubtitleRow
              key={item.id}
              item={item}
              displayMode={settings.displayMode}
              translateEnabled={settings.translateEnabled}
              subtitleLayout={effectiveLayout}
              fontSize={settings.fontSize}
              sourceTextColor={settings.sourceTextColor}
              translatedTextColor={settings.translatedTextColor}
              copyLabel={t.copySegmentTitle}
              copiedLabel={t.copiedLabel}
              isCopied={copiedId === item.id}
              onCopy={() => void handleCopy(formatSegmentText(item), item.id)}
              isHero={!subtitles.partial && idx === subtitles.finals.length - 1}
            />
          ))}
          {subtitles.partial && (
            <SubtitleRow
              key={subtitles.partial.id}
              item={subtitles.partial}
              displayMode={settings.displayMode}
              translateEnabled={settings.translateEnabled}
              subtitleLayout={effectiveLayout}
              fontSize={settings.fontSize}
              sourceTextColor={settings.sourceTextColor}
              translatedTextColor={settings.translatedTextColor}
              copyLabel={t.copySegmentTitle}
              copiedLabel={t.copiedLabel}
              isCopied={copiedId === subtitles.partial.id}
              onCopy={() =>
                subtitles.partial &&
                void handleCopy(
                  formatSegmentText(subtitles.partial),
                  subtitles.partial.id,
                )
              }
              isHero={true}
            />
          )}
        </div>

        {!autoScroll && hasContent && (
          <button
            type="button"
            class="mt-jump-latest"
            onClick={handleJumpToLatest}
            title="Resume auto-scroll to latest subtitle"
          >
            {t.jumpLatest}
          </button>
        )}
      </div>
    </div>
  );
}
