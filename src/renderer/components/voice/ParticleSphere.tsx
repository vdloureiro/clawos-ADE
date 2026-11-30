import { useEffect, useRef } from 'react'
import type { VoicePhase } from '@/lib/voice/engine'

/**
 * Esfera de partículas do modo voz: milhares de pontos de luz laranja numa esfera, com
 * poeira e anéis em volta, desenhados em WebGL. Ela se move com a conversa:
 *  - parada: gira devagar e respira;
 *  - ouvindo: as partículas são puxadas para o centro a cada sílaba;
 *  - pensando: acelera, e os anéis orbitam;
 *  - falando: pulsa no ritmo da voz, com ondas saindo do centro.
 */

const SPHERE = 16000
const DUST = 2600
const RING_POINTS = 900
const RINGS = 3

const VERTEX = `
attribute vec3 aPos;
attribute float aSeed;
attribute float aKind;
uniform float uTime;
uniform float uRot;
uniform float uRing;
uniform float uMic;
uniform float uVoice;
uniform float uThink;
uniform float uAspect;
uniform float uSize;
varying float vAlpha;
varying float vHeat;

float wave(vec3 p, float t) {
  return sin(p.x * 3.1 + t * 0.9) * sin(p.y * 2.7 - t * 0.7) * sin(p.z * 3.3 + t * 0.5);
}

vec3 rotY(vec3 p, float a) {
  float c = cos(a), s = sin(a);
  return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
}

vec3 rotX(vec3 p, float a) {
  float c = cos(a), s = sin(a);
  return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z);
}

void main() {
  vec3 p = aPos;
  float size = 1.0;
  float alpha = 1.0;
  float heat = 0.0;

  if (aKind < 0.5) {
    // Esfera: relevo que ondula, respiração, e as reações à escuta e à fala.
    float relief = wave(p * 1.4 + aSeed, uTime) * 0.6 + wave(p * 3.6, uTime * 1.7) * 0.4;
    // Casca com espessura: parte das partículas fica um pouco para dentro, o que dá corpo.
    float r = 1.0 - 0.16 * pow(fract(aSeed * 53.0), 3.0) + 0.025 * sin(uTime * 0.9);
    r += relief * (0.05 + 0.17 * uVoice + 0.09 * uThink);
    // Falando: ondas que sobem do centro para a borda.
    r += uVoice * 0.11 * sin(length(p.xy) * 9.0 - uTime * 9.0);
    // Ouvindo: cada partícula é puxada para dentro, em tempos um pouco diferentes.
    r -= uMic * (0.10 + 0.22 * fract(aSeed * 17.0));
    p *= r;
    p = rotY(p, uRot);
    heat = clamp(relief * 0.5 + 0.35 + uVoice * 0.45 + uMic * 0.35, 0.0, 1.0);
    size = 0.9 + 1.6 * pow(fract(aSeed * 31.0), 2.0);
    // Algumas partículas são faíscas mais fortes.
    alpha = 0.55 + 0.45 * step(0.93, fract(aSeed * 71.0));
  } else if (aKind < 1.5) {
    // Poeira: orbita mais longe e é empurrada pela voz.
    float far = 1.22 + 0.75 * fract(aSeed * 7.0);
    far += 0.05 * sin(uTime * 0.5 + aSeed * 30.0) + uVoice * 0.35 * fract(aSeed * 13.0) - uMic * 0.12;
    p = rotY(p * far, uRot * (0.35 + 0.5 * fract(aSeed * 3.0)));
    alpha = 0.3 + 0.45 * fract(aSeed * 11.0) + 0.3 * uThink;
    size = 0.7 + 1.1 * fract(aSeed * 19.0);
  } else {
    // Anéis: cada um no seu plano, girando no próprio eixo; aparecem mais ao pensar.
    float ring = floor(aSeed * 3.0);
    float spin = uRing * (0.7 + 0.35 * ring) * (mod(ring, 2.0) < 0.5 ? 1.0 : -1.0);
    p = rotY(p, spin + aSeed * 6.2831);
    p *= 1.42 + 0.17 * ring + 0.04 * uVoice;
    p = rotX(p, 1.15 + 0.5 * ring);
    p = rotY(p, 0.9 * ring + uRot * 0.2);
    alpha = 0.28 + 0.6 * uThink + 0.15 * uVoice;
    size = 0.8;
    heat = 0.3;
  }

  p = rotX(p, 0.32);
  float depth = 3.4 - p.z;
  float f = 1.7 / depth;
  gl_Position = vec4(p.x * f / uAspect, p.y * f, 0.0, 1.0);
  gl_PointSize = uSize * size * (3.2 / depth);
  // O lado de trás aparece mais apagado, o que dá o volume da esfera.
  // A borda brilha mais (ali as partículas se acumulam na linha de visão).
  float rim = 1.0 - abs(p.z) / max(length(p), 0.001);
  vAlpha = alpha * mix(0.3, 1.0, smoothstep(-1.4, 1.2, p.z)) * (0.75 + 0.6 * rim * rim);
  vHeat = heat;
}
`

const FRAGMENT = `
precision mediump float;
uniform float uGlow;
varying float vAlpha;
varying float vHeat;

void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, d);
  a *= a;
  vec3 ember = vec3(0.95, 0.36, 0.13);
  vec3 flame = vec3(1.0, 0.80, 0.52);
  vec3 color = mix(ember, flame, vHeat);
  float strength = a * vAlpha * uGlow;
  gl_FragColor = vec4(color * strength, strength);
}
`

/** Pontos da esfera (espiral de Fibonacci), da poeira (aleatórios) e dos anéis. */
function buildParticles(): Float32Array {
  const total = SPHERE + DUST + RINGS * RING_POINTS
  const data = new Float32Array(total * 5)
  let i = 0
  const put = (x: number, y: number, z: number, seed: number, kind: number) => {
    data.set([x, y, z, seed, kind], i)
    i += 5
  }
  // Gerador determinístico: a esfera é a mesma a cada abertura.
  let state = 0x9e3779b9
  const random = () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 0xffffffff
  }
  const golden = Math.PI * (3 - Math.sqrt(5))
  for (let n = 0; n < SPHERE; n++) {
    const y = 1 - (n / (SPHERE - 1)) * 2
    const radius = Math.sqrt(1 - y * y)
    put(Math.cos(golden * n) * radius, y, Math.sin(golden * n) * radius, random(), 0)
  }
  for (let n = 0; n < DUST; n++) {
    const y = random() * 2 - 1
    const angle = random() * Math.PI * 2
    const radius = Math.sqrt(1 - y * y)
    put(Math.cos(angle) * radius, y, Math.sin(angle) * radius, random(), 1)
  }
  for (let ring = 0; ring < RINGS; ring++) {
    for (let n = 0; n < RING_POINTS; n++) {
      // O anel não é contínuo: trechos com pontos e trechos vazios, como traços.
      const t = n / RING_POINTS
      if (Math.sin(t * Math.PI * 2 * (5 + ring * 2)) < -0.25) {
        put(0, 0, 0, 0, 3)
        continue
      }
      // A parte inteira da semente × 3 diz qual é o anel; o resto, a posição nele.
      put(1, (random() - 0.5) * 0.012, 0, (ring + t * 0.999) / 3, 2)
    }
  }
  return data
}

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)!
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
    throw new Error(gl.getShaderInfoLog(shader) ?? 'Falha ao compilar o shader.')
  return shader
}

export function ParticleSphere({
  phase,
  levels,
  sample,
}: {
  phase: VoicePhase
  /** Volumes atuais (0 a 1), atualizados fora do React. */
  levels: { mic: number; voice: number }
  /** Mede os volumes; chamada a cada quadro. */
  sample: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const phaseRef = useRef(phase)
  useEffect(() => {
    phaseRef.current = phase
  }, [phase])

  useEffect(() => {
    const canvas = canvasRef.current
    const gl = canvas?.getContext('webgl', {
      alpha: true,
      antialias: false,
      premultipliedAlpha: true,
    })
    if (!canvas || !gl) return
    let program: WebGLProgram
    try {
      program = gl.createProgram()!
      gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX))
      gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT))
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return
    } catch {
      return
    }
    gl.useProgram(program)
    const particles = buildParticles()
    const count = particles.length / 5
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, particles, gl.STATIC_DRAW)
    const attribute = (name: string, size: number, offset: number) => {
      const location = gl.getAttribLocation(program, name)
      gl.enableVertexAttribArray(location)
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, 20, offset)
    }
    attribute('aPos', 3, 0)
    attribute('aSeed', 1, 12)
    attribute('aKind', 1, 16)
    const uniform = (name: string) => gl.getUniformLocation(program, name)
    const u = {
      time: uniform('uTime'),
      rot: uniform('uRot'),
      ring: uniform('uRing'),
      mic: uniform('uMic'),
      voice: uniform('uVoice'),
      think: uniform('uThink'),
      aspect: uniform('uAspect'),
      size: uniform('uSize'),
      glow: uniform('uGlow'),
    }
    gl.enable(gl.BLEND)
    // Luz somada: onde as partículas se sobrepõem, o brilho aumenta.
    gl.blendFunc(gl.ONE, gl.ONE)
    gl.clearColor(0, 0, 0, 0)

    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const width = Math.max(1, Math.round(canvas.clientWidth * dpr))
      const height = Math.max(1, Math.round(canvas.clientHeight * dpr))
      if (canvas.width === width && canvas.height === height) return
      canvas.width = width
      canvas.height = height
      gl.viewport(0, 0, width, height)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    resize()

    let frame = 0
    let last = performance.now()
    let time = 0
    let rot = 0
    let ring = 0
    let mic = 0
    let voice = 0
    let think = 0
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw)
      // Escondida (outra tela do app): não gasta a placa de vídeo.
      if (canvas.clientWidth === 0 || canvas.offsetParent === null) {
        last = now
        return
      }
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      sample()
      const current = phaseRef.current
      // Sobe rápido e desce devagar, como um medidor de volume.
      const follow = (value: number, target: number, up: number, down: number) =>
        value + (target - value) * Math.min(1, dt * (target > value ? up : down))
      const micTarget =
        current === 'listening'
          ? Math.min(1, levels.mic * 9)
          : current === 'idle'
            ? Math.min(0.35, levels.mic * 4)
            : 0
      mic = follow(mic, micTarget, 22, 6)
      voice = follow(voice, Math.min(1, levels.voice * 5.5), 26, 7)
      think = follow(think, current === 'thinking' ? 1 : 0, 3, 2.2)
      if (!still) {
        time += dt * (1 + think * 1.4 + voice * 0.6)
        rot += dt * (0.1 + think * 0.75 + voice * 0.18)
        ring += dt * (0.25 + think * 2.2 + voice * 0.4)
      }
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.uniform1f(u.time, time)
      gl.uniform1f(u.rot, rot)
      gl.uniform1f(u.ring, ring)
      // Com "reduzir movimento", a esfera fica parada e só o brilho acompanha a conversa.
      gl.uniform1f(u.mic, still ? 0 : mic)
      gl.uniform1f(u.voice, still ? 0 : voice)
      gl.uniform1f(u.think, still ? 0 : think)
      gl.uniform1f(u.aspect, canvas.width / canvas.height)
      gl.uniform1f(u.size, (Math.min(canvas.width, canvas.height) / 520) * 2.1)
      gl.uniform1f(u.glow, 0.85 + voice * 0.5 + mic * 0.35 + think * 0.2)
      gl.drawArrays(gl.POINTS, 0, count)
    }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }, [levels, sample])

  return <canvas ref={canvasRef} className="size-full" aria-hidden />
}
