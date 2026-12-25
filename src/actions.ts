export const actionIds = {
  DecreaseByFixedAmount: 'aa6e9b74-e15c-48eb-b9bb-019581b87cdc',
  DecreaseByPercent: '4ca1cd99-1115-47c7-9d20-019581b87ceb',
  IncreaseByFixedAmount: 'ea053997-c208-4d04-9040-019581b87ceb',
  IncreaseByPercent: '6ff71419-03cd-4d1f-943f-019581b87ceb',
  RoundToWholeNumber: '2e4c73ad-d7b3-48a5-93e1-019581b87ceb',
  RoundToTen: '068727d5-8622-4076-8113-019581b87ceb',
  RoundToHundred: 'c58970db-7304-494e-8bbc-019581b87ceb',
  IncreaseByPercentIfPriceBetween: 'b18aee67-a8ae-4379-91cf-0197083ecb87',
  IncreaseByFixedAmountIfPriceBetween: '37efe727-80c9-466f-bf63-0197083ecb94',
  DecreaseByPercentIfPriceBetween: 'b9254894-cbcc-4d73-8deb-0197083ecb94',
  DecreaseByFixedAmountIfPriceBetween: 'a1266a26-1af8-4f9c-86e0-0197083ecb94',
  OverrideWithFixedPrice: 'a575fcb4-22a9-4a5d-82b1-019ab742afa7',
} as const;

export type ActionName = keyof typeof actionIds;

export const actionNames = Object.keys(actionIds) as ActionName[];

export function getActionName(actionId: string, apiName: string): string {
  return actionNames.find((name) => actionIds[name] === actionId.toLowerCase()) ?? apiName;
}
