import type { WaterproofApi } from '@core/types'

declare global {
  interface Window {
    waterproof: WaterproofApi
  }
}

export type ActiveTab =
  | 'documents'
  | 'constellation'
  | 'rag'
  | 'changes'
  | 'members'
  | 'discover'
  | 'models'
  | 'mcp'
  | 'settings'
