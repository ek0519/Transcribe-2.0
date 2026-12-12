import type {
  RuntimeMessage,
  WSClientConfigMessage,
  WSClientMessage,
  WSServerMessage,
} from '../../types/protocol';

interface ActiveCapture {
  stream: MediaStream;
  audioContext: AudioContext;
  sourceNode: MediaStreamAudioSourceNode;
  workletNode: AudioWorkletNode;
  silentGain: GainNode;
  ws: WebSocket;
  stopping: boolean;
  fatalErrorMessage: string | null;
}

let active: ActiveCapture | null = null;
let lastLevelSentAt = 0;

function sendRuntime(msg: RuntimeMessage): void {
  chrome.runtime.sendMessage(msg).catch(() => {
    // Background may not have listeners for every message
  });
}

async function stopCapture(notifyEnded = false, errorMessage: string | null = null): Promise<void> {
  const current = active;
  if (!current) return;
  active = null;
  current.stopping = true;

  try {
    current.workletNode.port.onmessage = null;
    current.workletNode.disconnect();
  } catch {
    // ignore disconnect errors
  }

  try {
    current.sourceNode.disconnect();
    current.silentGain.disconnect();
  } catch {
    // ignore disconnect errors
  }

  try {
    for (const track of current.stream.getTracks()) {
      track.onended = null;
      track.stop();
    }
  } catch {
    // ignore track stop errors
  }

  try {
    await current.audioContext.close();
  } catch {
    // ignore close errors
  }

  try {
    if (
      current.ws.readyState === WebSocket.OPEN ||
      current.ws.readyState === WebSocket.CONNECTING
    ) {
      current.ws.close(1000, 'Capture stopped');
    }
  } catch {
    // ignore ws close errors
  }

  if (notifyEnded) {
    sendRuntime({
      type: 'OFFSCREEN_STATE_CHANGE',
      wsConnected: false,
      error: errorMessage ?? current.fatalErrorMessage,
      ended: true,
    });
  }
}

async function startCapture(
  streamId: string,
  wsUrl: string,
  initialConfig: WSClientConfigMessage,
): Promise<void> {
  await stopCapture(false);

  const constraints: MediaStreamConstraints = {
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
      },
    } as unknown as MediaTrackConstraints,
    video: false,
  };

  const stream = await navigator.mediaDevices.getUserMedia(constraints);
  const audioContext = new AudioContext();
  if (audioContext.state === 'suspended') {
    await audioContext.resume();
  }

  const workletUrl = chrome.runtime.getURL('pcm-worklet.js');
  await audioContext.audioWorklet.addModule(workletUrl);

  const sourceNode = audioContext.createMediaStreamSource(stream);
  // Route tab audio directly to speakers so the user keeps hearing the tab.
  sourceNode.connect(audioContext.destination);

  const workletNode = new AudioWorkletNode(audioContext, 'pcm-resampler-processor');
  const silentGain = audioContext.createGain();
  silentGain.gain.value = 0;

  sourceNode.connect(workletNode);
  workletNode.connect(silentGain);
  silentGain.connect(audioContext.destination);

  const ws = new WebSocket(wsUrl);
  ws.binaryType = 'arraybuffer';

  const capture: ActiveCapture = {
    stream,
    audioContext,
    sourceNode,
    workletNode,
    silentGain,
    ws,
    stopping: false,
    fatalErrorMessage: null,
  };
  active = capture;

  for (const track of stream.getAudioTracks()) {
    track.onended = () => {
      if (active === capture && !capture.stopping) {
        void stopCapture(true, null);
      }
    };
  }

  workletNode.port.onmessage = (
    event: MessageEvent<{ type: string; buffer: ArrayBuffer; rms?: number }>,
  ) => {
    if (active !== capture || capture.stopping) return;
    const { type, buffer, rms } = event.data ?? {};
    if (type !== 'pcm' || !(buffer instanceof ArrayBuffer)) return;

    if (ws.readyState === WebSocket.OPEN) {
      ws.send(buffer);
    }

    const now = Date.now();
    if (typeof rms === 'number' && now - lastLevelSentAt >= 150) {
      lastLevelSentAt = now;
      sendRuntime({ type: 'OFFSCREEN_AUDIO_LEVEL', level: rms });
    }
  };

  ws.onopen = () => {
    if (active !== capture || capture.stopping) return;
    ws.send(JSON.stringify(initialConfig));
    sendRuntime({ type: 'OFFSCREEN_STATE_CHANGE', wsConnected: true, error: null });
  };

  ws.onmessage = (event: MessageEvent) => {
    if (active !== capture || capture.stopping) return;
    if (typeof event.data !== 'string') return;
    try {
      const parsed = JSON.parse(event.data) as WSServerMessage;
      if (parsed.type === 'error' && !parsed.recoverable) {
        capture.fatalErrorMessage = parsed.message;
      }
      sendRuntime({ type: 'OFFSCREEN_WS_EVENT', event: parsed });
    } catch {
      // Ignore malformed JSON frames
    }
  };

  ws.onerror = () => {
    if (active !== capture || capture.stopping) return;
    void stopCapture(
      true,
      capture.fatalErrorMessage ??
        'WebSocket connection to Transcribe 2.0 failed. Ensure the FastAPI server is running.',
    );
  };

  ws.onclose = (closeEvent) => {
    if (active !== capture || capture.stopping) return;
    let errorMsg: string | null = capture.fatalErrorMessage;
    if (!errorMsg && closeEvent.code !== 1000) {
      errorMsg =
        closeEvent.code === 4009
          ? 'Another Live Session is already active in MacTranscribe.'
          : closeEvent.reason || `Live session closed (code ${closeEvent.code})`;
    }
    void stopCapture(true, errorMsg);
  };
}

function sendWsJson(payload: WSClientMessage): boolean {
  if (!active || active.ws.readyState !== WebSocket.OPEN) return false;
  active.ws.send(JSON.stringify(payload));
  return true;
}

chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
  if (message.type === 'OFFSCREEN_START_CAPTURE') {
    startCapture(message.streamId, message.wsUrl, message.config)
      .then(() => sendResponse({ ok: true }))
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        void stopCapture(true, msg);
        sendResponse({ ok: false, error: msg });
      });
    return true;
  }

  if (message.type === 'OFFSCREEN_STOP_CAPTURE') {
    stopCapture(false)
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === 'OFFSCREEN_WS_SEND') {
    const sent = sendWsJson(message.payload);
    sendResponse({ ok: sent });
    return false;
  }

  return false;
});
