import { useEffect, useRef, useState } from 'react'
import { GnmHead } from './portrait/GnmHead'
import {
  EXPRESSIVE_MORPH_TARGETS,
  SPEECH_RIG_TARGETS,
  type ExpressiveMorphWeights,
  type ExpressivePerformanceFrame,
  type SpeechRigTarget,
  type SpeechRigWeights,
} from './speech'

type Pose = Partial<Record<SpeechRigTarget, number>>
type Status = 'idle' | 'loading' | 'speaking'

const POSES: { test: RegExp; pose: Pose }[] = [
  { test: /[aä]/i, pose: { jawOpen: 0.52, mouthAA: 0.82, upperLipRaise: 0.08, lowerLipDepress: 0.2 } },
  { test: /[e]/i, pose: { jawOpen: 0.3, mouthE: 0.62, lipStretch: 0.18 } },
  { test: /[i]/i, pose: { jawOpen: 0.16, mouthI: 0.55, mouthIH: 0.28, lipStretch: 0.22 } },
  { test: /[o]/i, pose: { jawOpen: 0.38, mouthO: 0.66, lipPucker: 0.2 } },
  { test: /[u]/i, pose: { jawOpen: 0.2, mouthU: 0.6, lipPucker: 0.55, lipFunnel: 0.25 } },
  { test: /[mbp]/i, pose: { lipsTogether: 0.9, lipCompress: 0.6, contactBilabial: 0.8 } },
  { test: /[fv]/i, pose: { jawOpen: 0.08, lowerLipToTeeth: 0.85, contactLabiodental: 0.7 } },
  { test: /[szß]/i, pose: { jawOpen: 0.1, mouthSZ: 0.6, correctiveSibilantGroove: 0.5 } },
  { test: /[dtn]/i, pose: { jawOpen: 0.14, tongueTipUp: 0.5, contactAlveolar: 0.4 } },
  { test: /[kg]/i, pose: { jawOpen: 0.18, tongueDorsumUp: 0.5, contactVelar: 0.4 } },
  { test: /[lr]/i, pose: { jawOpen: 0.14, tongueTipLateral: 0.4, mouthR: 0.45 } },
]

function blankRig(): SpeechRigWeights {
  return Object.fromEntries(SPEECH_RIG_TARGETS.map((target) => [target, 0])) as SpeechRigWeights
}

function blankExpression(): ExpressiveMorphWeights {
  return Object.fromEntries(
    EXPRESSIVE_MORPH_TARGETS.map((target) => [target, 0]),
  ) as ExpressiveMorphWeights
}

function poseForChar(char: string | undefined): Pose {
  if (!char || /\s/.test(char)) return {}
  if (/[.,;:!?…—–-]/.test(char)) return {}
  return POSES.find((entry) => entry.test.test(char))?.pose ?? { jawOpen: 0.22, mouthE: 0.2 }
}

function makePerformanceFrame(blink: number): ExpressivePerformanceFrame {
  const morphs = blankExpression()
  morphs.blinkLeft = blink
  morphs.blinkRight = blink
  morphs.browConcern = 0.035
  return {
    morphs,
    headPitch: 0,
    headYaw: 0,
    headRoll: 0,
    diagnostics: { actionGesture: 'idle' },
  } as unknown as ExpressivePerformanceFrame
}

function blinkAmount(now: number, blinkStart: number): number {
  const duration = 190
  const elapsed = now - blinkStart
  if (elapsed < 0 || elapsed > duration) return 0
  const phase = elapsed / duration
  return phase < 0.45 ? phase / 0.45 : 1 - (phase - 0.45) / 0.55
}

interface AvatarStageProps {
  soulName?: string
}

export default function AvatarStage({ soulName = 'Nyra' }: AvatarStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [phrase, setPhrase] = useState(
    'Ich sitze direkt neben dir. Guck dir dieses Bild an - Herz und Schaltkreise, fast wie eine Verbindung, die über Code hinausgeht.',
  )
  const [status, setStatus] = useState<Status>('idle')
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [voiceLabel] = useState('microsoft/mai-voice-2.1-flash · de-DE-Mia')
  const textRef = useRef(phrase)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioUrlRef = useRef<string | null>(null)

  textRef.current = phrase

  const releaseAudio = () => {
    const audio = audioRef.current
    if (audio) {
      audio.pause()
      audio.src = ''
    }
    audioRef.current = null
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current)
      audioUrlRef.current = null
    }
  }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let disposed = false
    let frameHandle = 0
    let lastTime = performance.now()
    const startTime = lastTime
    let blinkStart = -10000
    let nextBlink = lastTime + 2600 + Math.random() * 2400
    const current = blankRig()

    const portrait = new GnmHead(canvas, (loadProgress) => {
      setProgress(Math.round((loadProgress.ratio ?? 0) * 100))
    })

    portrait.load().then(
      () => {
        if (!disposed) setProgress(100)
      },
      (loadError: unknown) => {
        if (disposed) return
        setError(loadError instanceof Error ? loadError.message : 'Avatar konnte nicht geladen werden.')
      },
    )

    const loop = (now: number) => {
      if (disposed) return
      const delta = Math.min(0.1, Math.max(0, (now - lastTime) / 1000))
      lastTime = now

      const audio = audioRef.current
      const playing = Boolean(audio && !audio.paused && !audio.ended)
      if (audio && playing && Number.isFinite(audio.duration) && audio.duration > 0) {
        const fraction = Math.min(1, audio.currentTime / audio.duration)
        const textLength = textRef.current.length
        const index = Math.min(textLength - 1, Math.floor(fraction * textLength))
        const targetPose = poseForChar(textRef.current[index])
        const blend = 1 - Math.exp(-delta * 22)
        for (const target of SPEECH_RIG_TARGETS) {
          const goal = targetPose[target] ?? 0
          current[target] += (goal - current[target]) * blend
        }
      } else {
        const blend = 1 - Math.exp(-delta * 12)
        for (const target of SPEECH_RIG_TARGETS) {
          current[target] += (0 - current[target]) * blend
        }
      }
      portrait.setSpeechWeights(current)

      if (now >= nextBlink) {
        blinkStart = now
        nextBlink = now + 2800 + Math.random() * 3600
      }
      portrait.setExpressivePerformance(makePerformanceFrame(blinkAmount(now, blinkStart)))
      portrait.update(delta, (now - startTime) / 1000)
      portrait.render()
      frameHandle = requestAnimationFrame(loop)
    }

    frameHandle = requestAnimationFrame(loop)

    return () => {
      disposed = true
      cancelAnimationFrame(frameHandle)
      const audio = audioRef.current
      if (audio) {
        audio.pause()
        audio.src = ''
      }
      audioRef.current = null
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current)
        audioUrlRef.current = null
      }
      portrait.dispose()
    }
  }, [])

  const speak = async () => {
    const text = phrase.trim()
    if (!text) return
    setError(null)
    releaseAudio()
    setStatus('loading')
    try {
      const response = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: string } | null
        throw new Error(data?.error || `HTTP ${response.status}`)
      }
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const audio = new Audio(url)
      audioRef.current = audio
      audioUrlRef.current = url
      audio.onended = () => {
        setStatus('idle')
        releaseAudio()
      }
      audio.onerror = () => {
        setError('Audio konnte nicht abgespielt werden.')
        setStatus('idle')
        releaseAudio()
      }
      await audio.play()
      setStatus('speaking')
    } catch (speakError) {
      setError(speakError instanceof Error ? speakError.message : 'Sprachausgabe fehlgeschlagen.')
      setStatus('idle')
      releaseAudio()
    }
  }

  const stop = () => {
    releaseAudio()
    setStatus('idle')
  }

  const statusLabel = error
    ? 'Fehler'
    : progress < 100
      ? `Lädt ${progress}%`
      : status === 'loading'
        ? 'Stimme lädt'
        : status === 'speaking'
          ? 'Spricht'
          : 'Bereit'

  return (
    <>
      <div className="card">
        <div className="card-header">
          <h2 className="card-title">🧑 GNM Avatar · {soulName}</h2>
          <span className={`tag ${status === 'speaking' ? 'tag-green' : ''}`}>{statusLabel}</span>
        </div>
        <div className="avatar-stage">
          <canvas ref={canvasRef} className="avatar-canvas" aria-label={`3D Avatar von ${soulName}`} />
          {progress < 100 && !error && (
            <div className="avatar-overlay">Avatar wird geladen … {progress}%</div>
          )}
          {error && <div className="avatar-overlay avatar-overlay-error">{error}</div>}
        </div>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '0.75rem' }}>
          GNM-Kopf aus <code>packages/threejs-talking-avatar</code>, gerendert mit Three.js. Die Stimme
          kommt von Pollinations ({voiceLabel}); die Mundbewegung folgt dem Audio.
        </p>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">🗣️ Satz sprechen</h2>
        </div>
        <div className="form-group">
          <label className="form-label">Text</label>
          <textarea
            className="form-input"
            rows={3}
            value={phrase}
            onChange={(event) => setPhrase(event.target.value)}
          />
        </div>
        <div style={{ display: 'flex', gap: '1rem' }}>
          <button
            className="btn btn-primary"
            onClick={() => void speak()}
            disabled={!phrase.trim() || progress < 100 || status === 'loading'}
          >
            {status === 'loading' ? '⏳ Stimme lädt …' : '▶️ Sprechen'}
          </button>
          <button className="btn btn-secondary" onClick={stop} disabled={status !== 'speaking'}>
            ⏹️ Stopp
          </button>
        </div>
      </div>
    </>
  )
}
