import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type VoiceMode = 'push' | 'continuous' | 'wake'
export type DevView = 'final' | 'source' | 'masks' | 'depth' | 'normals' | 'background' | 'hands' | 'stages'
export type TrackingMode = 'flow+sam' | 'flow' | 'perframe' | 'sam2mem'

export interface Settings {
  cameraId: string | null
  resolution: '720p' | '1080p' | '480p'
  mirror: boolean
  voiceMode: VoiceMode
  wakeWord: string
  useClaude: boolean
  allowSnapshots: boolean
  speakReplies: boolean
  sounds: boolean
  subtitles: boolean
  watermark: boolean
  showEffectNames: boolean
  lowLatency: boolean
  gestures: boolean
  devMode: boolean
  devView: DevView
  trackingMode: TrackingMode
  compare: {
    naiveColor: boolean
    flatMetal: boolean
    hardMask: boolean
    naiveRemoval: boolean
    noDepth: boolean
  }
  splitView: boolean
  set: (p: Partial<Omit<Settings, 'set'>>) => void
}

export const useSettings = create<Settings>()(
  persist(
    (set) => ({
      cameraId: null,
      resolution: '720p',
      mirror: true,
      voiceMode: 'continuous',
      wakeWord: 'hey reality',
      useClaude: true,
      allowSnapshots: false,
      speakReplies: false,
      sounds: true,
      subtitles: true,
      watermark: true,
      showEffectNames: true,
      lowLatency: false,
      gestures: true,
      devMode: false,
      devView: 'final',
      trackingMode: 'flow+sam',
      compare: { naiveColor: false, flatMetal: false, hardMask: false, naiveRemoval: false, noDepth: false },
      splitView: false,
      set: (p) => set(p),
    }),
    {
      name: 'reality-studio-settings',
      partialize: (s) => {
        const { set: _set, devView: _dv, splitView: _sv, compare: _c, ...rest } = s
        void _set; void _dv; void _sv; void _c
        return rest
      },
    },
  ),
)
