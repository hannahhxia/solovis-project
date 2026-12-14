/** What a plan or account page gives its history panel (built in M4-T06). */
export interface HistoryPanelProps {
  readonly subject: { readonly kind: 'plan' | 'account'; readonly id: string };
  /** When this changes, the panel reads again from the newest entry. */
  readonly refreshKey: number;
}
