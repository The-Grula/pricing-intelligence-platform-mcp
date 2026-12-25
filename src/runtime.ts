export interface Runtime {
  env: Record<string, string | undefined>;
  workingFolder: string;
  sleep: (milliseconds: number) => Promise<void>;
}
