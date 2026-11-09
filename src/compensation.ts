export interface CompensationInput {
  salaryPaise: number;
  bonusPaise: number;
  targetLabel: string;
  targetQuantity: number;
  completedQuantity: number;
}

export interface Compensation extends CompensationInput {
  month: string;
  targetMet: boolean;
  earnedBonusPaise: number;
  grossPaise: number;
}

export interface CompensationResponse {
  month: string;
  compensation: Compensation | null;
}
