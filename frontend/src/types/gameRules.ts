/**
 * Настройки партии «Тысяча».
 * Используются в форме создания комнаты и на вкладке «Настройки партии» за столом.
 * Значения по умолчанию — базовые правила из «Правил Тысячи».
 */
export interface GameRules {
  // Основное
  maxPlayers: 3 | 4
  biddingStep: number
  winScore: 1000 | 1005
  limitBidToMarriages: boolean
  dealerOpensAt100: boolean

  // Роспись
  writeOffEnabled: boolean
  writeOffOpponentsGet: '60' | 'halfBid'
  writeOffBidderPays: boolean
  writeOffLimit: number
  writeOffThirdPenalty: number

  // Золотой кон
  goldenKonEnabled: boolean
  goldenKonRounds: number
  goldenKonMultiplier: number
  goldenKonResolution: 'normal' | 'resetContinue' | 'resetRestart'

  // Особые счета
  resetAt555: boolean
  resetAtMinus555: boolean

  // Бочка
  barrelEnabled: boolean
  barrelAt: number
  barrelCapAtThreshold: boolean
  barrelJumpOnly: boolean
  barrelRequireOwnBid: boolean
  barrelJumpMin: number
  barrelOnlyOne: boolean
  barrelKnockOffPenalty: number
  barrelAttempts: number
  barrelPenalty: number
  barrelSlidesBeforeReset: number

  // Штрафы и марьяжи
  roundTo5ForNonBidder: boolean
  boltAfter3Zeros: 'none' | 'any' | 'consecutive'
  boltPenalty: number
  marriageFromFirstTrick: boolean
  aceMarriage: 'off' | 'firstAce200' | 'fourthAceTrump200'

  // Пересдачи
  redealFourNines: boolean
  redealFourNinesAfterDiscard: boolean
  redealLowHand: boolean
  redealTalonUnder5: boolean

  // Тёмная игра
  darkBidMode: 'off' | 'any' | 'behindDealer'
  darkMarriage: boolean
}

export const DEFAULT_GAME_RULES: GameRules = {
  maxPlayers: 3,
  biddingStep: 5,
  winScore: 1000,
  limitBidToMarriages: true,
  dealerOpensAt100: true,

  writeOffEnabled: true,
  writeOffOpponentsGet: 'halfBid',
  writeOffBidderPays: true,
  writeOffLimit: 3,
  writeOffThirdPenalty: 120,

  goldenKonEnabled: false,
  goldenKonRounds: 3,
  goldenKonMultiplier: 2,
  goldenKonResolution: 'normal',

  resetAt555: false,
  resetAtMinus555: false,

  barrelEnabled: true,
  barrelAt: 880,
  barrelCapAtThreshold: true,
  barrelJumpOnly: true,
  barrelRequireOwnBid: true,
  barrelJumpMin: 120,
  barrelOnlyOne: true,
  barrelKnockOffPenalty: 120,
  barrelAttempts: 3,
  barrelPenalty: 120,
  barrelSlidesBeforeReset: 3,

  roundTo5ForNonBidder: true,
  boltAfter3Zeros: 'any',
  boltPenalty: 120,
  marriageFromFirstTrick: false,
  aceMarriage: 'off',

  redealFourNines: true,
  redealFourNinesAfterDiscard: true,
  redealLowHand: true,
  redealTalonUnder5: false,

  darkBidMode: 'off',
  darkMarriage: false,
}

export type PresetName = 'classic' | 'contract'

export const PRESETS: Record<PresetName, { label: string; hint: string; rules: GameRules }> = {
  classic: {
    label: 'Классика',
    hint: 'Базовые правила из «Правил Тысячи»',
    rules: { ...DEFAULT_GAME_RULES },
  },
  contract: {
    label: 'Договорной',
    hint: 'Золотой кон, 555 → 0, роспись по 60 без вычета заказа',
    rules: {
      ...DEFAULT_GAME_RULES,
      goldenKonEnabled: true,
      resetAt555: true,
      writeOffOpponentsGet: '60',
      writeOffBidderPays: false,
    },
  },
}

/** Приводим настройки к полному набору (для старых игр и частичных данных). */
export function normalizeRules(partial?: Partial<GameRules> | null): GameRules {
  const merged = { ...DEFAULT_GAME_RULES, ...(partial || {}) }
  // Совместимость со старыми полями движка
  const legacy = (partial || {}) as any
  if (legacy.need1005ToWin === true) merged.winScore = 1005
  if (legacy.goldenKonFirst3Rounds === true) merged.goldenKonEnabled = true
  if (legacy.allowDarkMarriage === true) merged.darkMarriage = true
  if (legacy.darkBidAllowed === true && merged.darkBidMode === 'off') merged.darkBidMode = 'any'
  return merged
}

/** Преобразование в формат движка (RuleSet) при создании комнаты. */
export function toEngineRules(rules: GameRules): Record<string, any> {
  return {
    ...rules,
    need1005ToWin: rules.winScore === 1005,
    goldenKonFirst3Rounds: rules.goldenKonEnabled,
    darkBidAllowed: rules.darkBidMode !== 'off',
    allowDarkMarriage: rules.darkMarriage,
    barrelAt: rules.barrelAt,
  }
}
