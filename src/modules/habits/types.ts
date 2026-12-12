import type { TFile } from "obsidian";

export type Dict<T> = Record<string, T>;
/** Property bag read from a note's frontmatter. */
export type Frontmatter = Record<string, unknown>;
/** "YYYY-MM-DD" */
export type DateStr = string;

export interface Prefs {
  folder: string;
  color: string;
  weekStart: number;
  todayCollapsed: boolean;
  todayMode: "day" | "week";
  gridMode: "year" | "half";
  clickToToggle: boolean;
  dashboardName: string;
  habitsDir: string;
  routineDir: string;
  archiveDir: string;
  habitOrder?: string[];
  modes?: Dict<string>;
  goalsFolded?: Dict<boolean>;
  routineFolded?: Dict<boolean>;
}

/** Month key ("YYYY-MM") -> value. */
export type MonthMap = Dict<number>;
export type MonthDays = Dict<number[]>;
export type ItemMap = Map<DateStr, string[]>;

export interface Period { days: number; start: DateStr }

export interface Schedule { days?: number[]; n?: number }

export interface BlockOptions {
  habits?: string[];
  weeks?: number;
  year?: "this" | number;
  color?: string;
  folder?: string;
  goal?: number;
  view?: "day" | "week" | "today";
}

export interface HabitBase {
  name: string;
  key: string;
  fm: Frontmatter;
  color: string;
  freqs: MonthMap;
  freqsRaw: MonthMap;
  days: MonthDays;
  file: TFile;
  folder: string;
  path: string;
  conflicts: DateStr[];
  recordSignatures: Map<DateStr, string>;
  items: ItemMap | null;
  isItems: boolean;
  archived: boolean;
  startDate: DateStr;
  hiddenItems: string[];
  /** Name of the routine this habit belongs to ("" = none). */
  routine: string;
}

export interface CheckHabit extends HabitBase {
  kind: "check";
  set: Set<DateStr>;
  period: Period | null;
}

export interface MeasureHabit extends HabitBase {
  kind: "measure";
  set: Set<DateStr>;
  unit: string;
  entries: Map<DateStr, number>;
  explicit: MonthMap;
  monthGoals: MonthMap;
  period?: Period | null;
}

export type Habit = CheckHabit | MeasureHabit;

/** A routine: a card that groups several habits. Its file lives in the routine folder. */
export interface RoutineInfo {
  name: string;
  key: string;
  file: TFile;
  folder: string;
  path: string;
  fm: Frontmatter;
  color: string;
}

/** An optional callback (cards only show a control when its callback is given). */
export type Cb<A extends unknown[] = []> = ((...a: A) => void | Promise<unknown>) | null | undefined;

/** Everything a habit card needs to draw itself and react to clicks. */
export interface CardOpts {
  color?: string;
  weekStart?: number;
  weeks?: number;
  range?: "recent" | "year" | "all";
  year?: number;
  yearFixed?: boolean;
  mode?: "year" | "month";
  monthAnchor?: Date;
  weekAnchor?: Date;
  freqs?: MonthMap;
  freqsRaw?: MonthMap;
  days?: MonthDays;
  period?: Period | null;
  today?: Date;
  measure?: boolean;
  unit?: string;
  entries?: Map<DateStr, number>;
  monthGoals?: MonthMap;
  itemsOf?: ((ds: DateStr) => string[]) | null;
  itemsAll?: ItemMap | null;
  selDay?: DateStr;
  focusDay?: DateStr;
  gridScroll?: number;
  gridKey?: string;
  goalsFolded?: boolean;
  onColor?: Cb<[MouseEvent]>;
  onMore?: Cb<[MouseEvent]>;
  onYear?: Cb<[number]>;
  onMode?: Cb<["year" | "month"]>;
  onNav?: Cb<[number]>;
  onWeekNav?: Cb<[number]>;
  onExtend?: Cb<[number]>;
  onPeriod?: Cb<[MouseEvent]>;
  onArchive?: Cb;
  onGoals?: Cb<[number]>;
  onFoldGoals?: Cb<[boolean]>;
  onToggle?: Cb<[DateStr, boolean]>;
  onSelect?: Cb<[DateStr]>;
  onValue?: Cb<[DateStr, number]>;
  onMonthGoal?: Cb<[string, number]>;
}

/** What the week strip and the month view need on top of CardOpts. */
export interface PeriodOpts extends CardOpts {
  today: Date;
  weekStart: number;
  kind: "check" | "measure";
  freqOf?: (ws: Date) => number;
  goalOf?: (ds: DateStr) => number;
  minDate?: DateStr;
  value: (ds: DateStr) => number;
  hit: (ds: DateStr) => boolean;
  onTap?: Cb<[DateStr]>;
  onCell?: Cb<[DateStr]>;
}

/** What the "today" bar (day strip and week table) needs. */
export interface TodayOpts {
  colorOf: (h: Habit) => string;
  weekStart?: number;
  mode: "day" | "week";
  selected: DateStr;
  onDate: (ds: DateStr, focus: string) => void;
  onPickDate: (ds: DateStr) => void;
  collapsed?: boolean;
  onCollapse?: Cb;
  onMode?: Cb<["day" | "week"]>;
  onCheck: (h: Habit, ds: DateStr) => void | Promise<unknown>;
  onValue: (h: Habit, ds: DateStr) => void | Promise<unknown>;
  onItems?: Cb<[Habit, DateStr]>;
  /** Routine name (NFC) -> color. Habits that belong to one of these show up as one chip. */
  routines?: Map<string, string>;
  routineOpen?: (name: string) => boolean;
  onRoutineToggle?: Cb<[string]>;
}

/** What the summary card on the main screen needs. */
export interface CompactOpts extends Omit<CardOpts, "mode" | "today" | "weekStart"> {
  today: Date;
  weekStart: number;
  mode?: "year" | "half";
  rangeStart: Date;
  rangeEnd: Date;
  rangeText?: string;
  isCurrent?: boolean;
  refDate?: Date;
  onOpen?: Cb;
  onRestore?: Cb;
  cellLabel?: (ds: DateStr, v: number) => string;
}

/** What a routine card on the main screen needs. */
export interface RoutineOpts extends CompactOpts {
  folded: boolean;
  onFold: Cb<[boolean]>;
  onAdd: Cb;
  onCell: (h: Habit, ds: DateStr) => void | Promise<unknown>;
  onKid: (h: Habit) => void;
}
