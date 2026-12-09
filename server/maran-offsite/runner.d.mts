export type SafeReport = {
  ok?: boolean; state?: string; error?: string; id?: string; automatic?: boolean;
  restorationVerified?: boolean; [name: string]: unknown;
};
export function checkReady(env: NodeJS.ProcessEnv): Promise<SafeReport>;
export function capture(env: NodeJS.ProcessEnv): Promise<SafeReport>;
export function status(env: NodeJS.ProcessEnv): Promise<{
  available: boolean; configured: boolean; error: string | null; active: boolean;
  automatic: boolean; last: Record<string, unknown> | null; attemptsToday: number | null; limits: Record<string, number>;
}>;
