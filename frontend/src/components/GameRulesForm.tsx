import { GameRules, PRESETS, PresetName } from '../types/gameRules'

type Field =
  | { kind: 'bool'; key: keyof GameRules; label: string; hint?: string }
  | { kind: 'number'; key: keyof GameRules; label: string; min?: number; max?: number; step?: number; hint?: string }
  | { kind: 'select'; key: keyof GameRules; label: string; options: { value: string | number; label: string }[]; hint?: string }

interface Group {
  title: string
  fields: Field[]
}

const GROUPS: Group[] = [
  {
    title: 'Основное',
    fields: [
      { kind: 'select', key: 'maxPlayers', label: 'Игроков за столом', options: [{ value: 3, label: '3 (трое играют)' }] },
      { kind: 'select', key: 'biddingStep', label: 'Шаг торгов', options: [{ value: 5, label: 'по 5' }, { value: 10, label: 'по 10' }] },
      { kind: 'select', key: 'winScore', label: 'Победа', options: [{ value: 1000, label: '1000 очков' }, { value: 1005, label: 'больше 1000 (1005)' }] },
      { kind: 'bool', key: 'limitBidToMarriages', label: 'Предел торгов: 120 + марьяжи на руках', hint: 'Базовое правило' },
      { kind: 'bool', key: 'dealerOpensAt100', label: 'Раздающий сразу заказывает 100' },
    ],
  },
  {
    title: 'Роспись',
    fields: [
      { kind: 'bool', key: 'writeOffEnabled', label: 'Роспись разрешена' },
      { kind: 'select', key: 'writeOffOpponentsGet', label: 'Соперникам', options: [{ value: 'halfBid', label: 'по половине заказа' }, { value: '60', label: 'по 60' }] },
      { kind: 'bool', key: 'writeOffBidderPays', label: 'У расписавшегося вычитать заказ' },
      { kind: 'select', key: 'writeOffLimit', label: 'Лимит росписей за партию', hint: 'После лимита расписываться нельзя', options: [{ value: 0, label: 'без лимита' }, { value: 3, label: '3' }, { value: 5, label: '5' }] },
      { kind: 'select', key: 'writeOffThirdPenalty', label: 'Штраф за третью (лимитную) роспись', options: [{ value: 0, label: 'нет' }, { value: 120, label: '−120' }] },
    ],
  },
  {
    title: 'Золотой кон',
    fields: [
      { kind: 'bool', key: 'goldenKonEnabled', label: 'Золотой кон включён' },
      { kind: 'select', key: 'goldenKonRounds', label: 'Раздач', options: [{ value: 3, label: '3' }] },
      { kind: 'select', key: 'goldenKonMultiplier', label: 'Множитель', hint: 'очки, марьяжи, тузовый марьяж, болты и росписи', options: [{ value: 2, label: '×2' }] },
      {
        kind: 'select',
        key: 'goldenKonResolution',
        label: 'Если заказ не взят за все раздачи',
        hint: 'Ни один заказчик не выполнил заказ',
        options: [
          { value: 'normal', label: 'играть дальше как обычно' },
          { value: 'resetContinue', label: 'обнулить счёт и играть дальше' },
          { value: 'resetRestart', label: 'обнулить счёт и повторить золотой кон' },
        ],
      },
    ],
  },
  {
    title: 'Особые счета',
    fields: [
      { kind: 'bool', key: 'resetAt555', label: '555 очков → счёт 0' },
      { kind: 'bool', key: 'resetAtMinus555', label: '−555 очков → счёт 0' },
      { kind: 'bool', key: 'roundTo5ForNonBidder', label: 'Округлять очки соперников до 5' },
    ],
  },
  {
    title: 'Бочка',
    fields: [
      { kind: 'bool', key: 'barrelEnabled', label: 'Бочка включена' },
      { kind: 'select', key: 'barrelAt', label: 'Порог бочки', options: [{ value: 880, label: '880' }, { value: 780, label: '780' }, { value: 980, label: '980' }] },
      { kind: 'bool', key: 'barrelCapAtThreshold', label: 'Больше порога не начисляется (ровно порог)' },
      { kind: 'bool', key: 'barrelJumpOnly', label: 'Сойти можно только прыжком' },
      { kind: 'bool', key: 'barrelRequireOwnBid', label: 'Прыжок только при своей игре' },
      { kind: 'select', key: 'barrelJumpMin', label: 'Минимальный прыжок', options: [{ value: 120, label: '120' }, { value: 100, label: '100' }] },
      { kind: 'bool', key: 'barrelOnlyOne', label: 'На бочке только один игрок' },
      { kind: 'select', key: 'barrelKnockOffPenalty', label: 'Кто сел на бочку — прежний падает', options: [{ value: 120, label: 'да, −120' }, { value: 0, label: 'нет' }] },
      { kind: 'select', key: 'barrelAttempts', label: 'Неудачных раундов на бочке', options: [{ value: 3, label: '3' }, { value: 2, label: '2' }, { value: 4, label: '4' }] },
      { kind: 'select', key: 'barrelPenalty', label: 'Штраф за скатывание', options: [{ value: 120, label: '−120' }, { value: 100, label: '−100' }] },
      { kind: 'select', key: 'barrelSlidesBeforeReset', label: 'Скатываний до обнуления', options: [{ value: 3, label: '3' }, { value: 0, label: 'не обнулять' }] },
    ],
  },
  {
    title: 'Штрафы и марьяжи',
    fields: [
      { kind: 'select', key: 'boltAfter3Zeros', label: 'Болты (накопительно)', options: [{ value: 'none', label: 'не считать' }, { value: 'any', label: '3 болта → −120' }, { value: 'consecutive', label: '3 болта (старое правило)' }] },
      { kind: 'select', key: 'boltPenalty', label: 'Штраф за болт', options: [{ value: 120, label: '−120' }, { value: 100, label: '−100' }] },
      { kind: 'bool', key: 'marriageFromFirstTrick', label: 'Марьяж можно с первой взятки' },
      { kind: 'select', key: 'aceMarriage', label: 'Тузовый марьяж', options: [
        { value: 'off', label: 'выкл' },
        { value: 'firstAce200', label: '+200 за первый туз (4 туза)' },
        { value: 'fourthAceTrump200', label: '200 за 4-й туз + козырь' },
      ] },
    ],
  },
  {
    title: 'Пересдачи',
    fields: [
      { kind: 'bool', key: 'redealFourNines', label: '4 девятки на руке → пересдача' },
      { kind: 'bool', key: 'redealFourNinesAfterDiscard', label: '4 девятки после сноса → пересдача' },
      { kind: 'bool', key: 'redealLowHand', label: 'Меньше 14 очков на руке → пересдача' },
      { kind: 'bool', key: 'redealTalonUnder5', label: 'Прикуп меньше 5 очков при заказе 100 → пересдача' },
    ],
  },
  {
    title: 'Тёмная игра',
    fields: [
      { kind: 'select', key: 'darkBidMode', label: '«Втемную»', options: [
        { value: 'off', label: 'выкл' },
        { value: 'any', label: 'любой игрок' },
        { value: 'behindDealer', label: 'только сидящий за раздающим' },
      ] },
      { kind: 'bool', key: 'darkMarriage', label: 'Тёмный марьяж' },
    ],
  },
]

interface Props {
  rules: GameRules
  onChange: (rules: GameRules) => void
  showPresets?: boolean
  disabled?: boolean
}

export default function GameRulesForm({ rules, onChange, showPresets = false, disabled = false }: Props) {
  const set = (key: keyof GameRules, value: any) => onChange({ ...rules, [key]: value })

  const applyPreset = (name: PresetName) => onChange({ ...PRESETS[name].rules })

  return (
    <div className="space-y-3">
      {showPresets && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-gray-400">Пресеты:</span>
          {(Object.keys(PRESETS) as PresetName[]).map((name) => (
            <button
              key={name}
              type="button"
              disabled={disabled}
              onClick={() => applyPreset(name)}
              title={PRESETS[name].hint}
              className="px-3 py-1 rounded-lg bg-gray-700 hover:bg-gray-600 text-xs font-bold text-white disabled:opacity-50"
            >
              {PRESETS[name].label}
            </button>
          ))}
        </div>
      )}

      {GROUPS.map((group) => (
        <details key={group.title} className="rounded-lg border border-gray-700 bg-gray-900/40" open={group.title === 'Основное'}>
          <summary className="cursor-pointer px-3 py-2 text-sm font-bold text-white">{group.title}</summary>
          <div className="px-3 pb-3 space-y-2">
            {group.fields.map((f) => {
              const value = rules[f.key]
              return (
                <label key={String(f.key)} className="flex items-center justify-between gap-3 text-xs text-gray-300">
                  <span className="flex-1">
                    {f.label}
                    {f.hint && <span className="block text-[10px] text-gray-500">{f.hint}</span>}
                  </span>
                  {f.kind === 'bool' ? (
                    <input
                      type="checkbox"
                      disabled={disabled}
                      checked={Boolean(value)}
                      onChange={(e) => set(f.key, e.target.checked)}
                      className="w-4 h-4 accent-green-500"
                    />
                  ) : f.kind === 'number' ? (
                    <input
                      type="number"
                      disabled={disabled}
                      value={Number(value)}
                      min={f.min}
                      max={f.max}
                      step={f.step}
                      onChange={(e) => set(f.key, Number(e.target.value))}
                      className="w-24 bg-gray-700 border border-gray-600 rounded px-2 py-1 text-white disabled:opacity-50"
                    />
                  ) : (
                    <select
                      disabled={disabled}
                      value={String(value)}
                      onChange={(e) => {
                        const raw = e.target.value
                        const opt = f.options.find((o) => String(o.value) === raw)
                        set(f.key, opt ? opt.value : raw)
                      }}
                      className="w-44 bg-gray-700 border border-gray-600 rounded px-2 py-1 text-white disabled:opacity-50"
                    >
                      {f.options.map((o) => (
                        <option key={String(o.value)} value={String(o.value)}>{o.label}</option>
                      ))}
                    </select>
                  )}
                </label>
              )
            })}
          </div>
        </details>
      ))}
    </div>
  )
}
