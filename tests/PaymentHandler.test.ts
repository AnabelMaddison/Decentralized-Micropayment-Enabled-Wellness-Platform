import { describe, it, expect, beforeEach } from "vitest";
import { uintCV, principalCV, stringUtf8CV } from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 100;
const ERR_INVALID_AMOUNT = 101;
const ERR_INVALID_RECIPIENT = 102;
const ERR_INSUFFICIENT_BALANCE = 103;
const ERR_TOKEN_NOT_SET = 104;
const ERR_INVALID_FEE = 108;
const ERR_INVALID_TIMESTAMP = 110;
const ERR_INVALID_PAYMENT_TYPE = 112;
const ERR_ESCROW_NOT_FOUND = 114;
const ERR_INVALID_REFUND = 115;
const ERR_INVALID_BATCH_SIZE = 116;
const ERR_PAYMENT_ALREADY_PROCESSED = 117;
const ERR_INVALID_STATUS = 118;
const ERR_INVALID_CURRENCY = 119;
const ERR_INVALID_UPDATE_PARAM = 120;

interface Payment {
  sender: string;
  recipient: string;
  amount: number;
  timestamp: number;
  status: boolean;
  paymentType: string;
  currency: string;
}

interface Escrow {
  payer: string;
  payee: string;
  amount: number;
  releaseTime: number;
  status: boolean;
}

interface Refund {
  paymentId: number;
  amount: number;
  timestamp: number;
  status: boolean;
}

type Result<T> = { ok: true; value: T } | { ok: false; value: number };

class PaymentHandlerMock {
  state: {
    tokenContract: string | null;
    admin: string;
    paymentFee: number;
    maxPaymentsPerTx: number;
    nextPaymentId: number;
    escrowFee: number;
    refundWindow: number;
    earnings: Map<string, number>;
    payments: Map<number, Payment>;
    escrows: Map<number, Escrow>;
    refunds: Map<number, Refund>;
    paymentBatches: Map<number, number[]>;
  } = {
    tokenContract: null,
    admin: "ST1ADMIN",
    paymentFee: 10,
    maxPaymentsPerTx: 50,
    nextPaymentId: 0,
    escrowFee: 5,
    refundWindow: 144,
    earnings: new Map(),
    payments: new Map(),
    escrows: new Map(),
    refunds: new Map(),
    paymentBatches: new Map(),
  };
  blockHeight: number = 0;
  caller: string = "ST1TEST";
  tokenBalances: Map<string, number> = new Map([["ST1TEST", 100000], ["ST1RECIP", 0]]);
  tokenTransfers: Array<{ amount: number; from: string; to: string }> = [];

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      tokenContract: null,
      admin: "ST1ADMIN",
      paymentFee: 10,
      maxPaymentsPerTx: 50,
      nextPaymentId: 0,
      escrowFee: 5,
      refundWindow: 144,
      earnings: new Map(),
      payments: new Map(),
      escrows: new Map(),
      refunds: new Map(),
      paymentBatches: new Map(),
    };
    this.blockHeight = 0;
    this.caller = "ST1TEST";
    this.tokenBalances = new Map([["ST1TEST", 100000], ["ST1RECIP", 0]]);
    this.tokenTransfers = [];
  }

  getEarnings(user: string): number {
    return this.state.earnings.get(user) || 0;
  }

  setTokenContract(contract: string): Result<boolean> {
    if (this.caller !== this.state.admin) return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.tokenContract = contract;
    return { ok: true, value: true };
  }

  setPaymentFee(newFee: number): Result<boolean> {
    if (this.caller !== this.state.admin) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (newFee > 100) return { ok: false, value: ERR_INVALID_FEE };
    this.state.paymentFee = newFee;
    return { ok: true, value: true };
  }

  setEscrowFee(newFee: number): Result<boolean> {
    if (this.caller !== this.state.admin) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (newFee > 50) return { ok: false, value: ERR_INVALID_FEE };
    this.state.escrowFee = newFee;
    return { ok: true, value: true };
  }

  setRefundWindow(newWindow: number): Result<boolean> {
    if (this.caller !== this.state.admin) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (newWindow <= 0) return { ok: false, value: ERR_INVALID_UPDATE_PARAM };
    this.state.refundWindow = newWindow;
    return { ok: true, value: true };
  }

  makeMicropayment(recipient: string, amount: number, ptype: string, cur: string): Result<number> {
    if (amount <= 0) return { ok: false, value: ERR_INVALID_AMOUNT };
    if (recipient === this.caller) return { ok: false, value: ERR_INVALID_RECIPIENT };
    if (!this.state.tokenContract) return { ok: false, value: ERR_TOKEN_NOT_SET };
    if (!["micropayment", "subscription", "donation"].includes(ptype)) return { ok: false, value: ERR_INVALID_PAYMENT_TYPE };
    if (!["STX", "WLT"].includes(cur)) return { ok: false, value: ERR_INVALID_CURRENCY };
    const feeAmount = Math.floor((amount * this.state.paymentFee) / 100);
    const netAmount = amount - feeAmount;
    if ((this.tokenBalances.get(this.caller) || 0) < amount) return { ok: false, value: ERR_INSUFFICIENT_BALANCE };
    this.tokenBalances.set(this.caller, (this.tokenBalances.get(this.caller) || 0) - amount);
    this.tokenBalances.set("contract", (this.tokenBalances.get("contract") || 0) + amount);
    const id = this.state.nextPaymentId;
    this.state.payments.set(id, {
      sender: this.caller,
      recipient,
      amount,
      timestamp: this.blockHeight,
      status: true,
      paymentType: ptype,
      currency: cur,
    });
    this.state.earnings.set(recipient, (this.state.earnings.get(recipient) || 0) + netAmount);
    this.state.nextPaymentId++;
    return { ok: true, value: id };
  }

  withdrawEarnings(): Result<number> {
    const balance = this.getEarnings(this.caller);
    if (balance <= 0) return { ok: false, value: ERR_INSUFFICIENT_BALANCE };
    if (!this.state.tokenContract) return { ok: false, value: ERR_TOKEN_NOT_SET };
    this.tokenBalances.set(this.caller, (this.tokenBalances.get(this.caller) || 0) + balance);
    this.tokenBalances.set("contract", (this.tokenBalances.get("contract") || 0) - balance);
    this.state.earnings.set(this.caller, 0);
    return { ok: true, value: balance };
  }

  createEscrow(payee: string, amount: number, releaseTime: number): Result<number> {
    if (amount <= 0) return { ok: false, value: ERR_INVALID_AMOUNT };
    if (payee === this.caller) return { ok: false, value: ERR_INVALID_RECIPIENT };
    if (!this.state.tokenContract) return { ok: false, value: ERR_TOKEN_NOT_SET };
    if (releaseTime < this.blockHeight) return { ok: false, value: ERR_INVALID_TIMESTAMP };
    const feeAmount = Math.floor((amount * this.state.escrowFee) / 100);
    const netAmount = amount - feeAmount;
    if ((this.tokenBalances.get(this.caller) || 0) < amount) return { ok: false, value: ERR_INSUFFICIENT_BALANCE };
    this.tokenBalances.set(this.caller, (this.tokenBalances.get(this.caller) || 0) - amount);
    this.tokenBalances.set("contract", (this.tokenBalances.get("contract") || 0) + amount);
    const id = this.state.nextPaymentId;
    this.state.escrows.set(id, {
      payer: this.caller,
      payee,
      amount: netAmount,
      releaseTime,
      status: false,
    });
    this.state.nextPaymentId++;
    return { ok: true, value: id };
  }

  releaseEscrow(id: number): Result<boolean> {
    const escrow = this.state.escrows.get(id);
    if (!escrow) return { ok: false, value: ERR_ESCROW_NOT_FOUND };
    if (escrow.payer !== this.caller) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (this.blockHeight < escrow.releaseTime) return { ok: false, value: ERR_INVALID_TIMESTAMP };
    if (escrow.status) return { ok: false, value: ERR_INVALID_STATUS };
    this.tokenBalances.set(escrow.payee, (this.tokenBalances.get(escrow.payee) || 0) + escrow.amount);
    this.tokenBalances.set("contract", (this.tokenBalances.get("contract") || 0) - escrow.amount);
    this.state.escrows.set(id, { ...escrow, status: true });
    return { ok: true, value: true };
  }

  requestRefund(paymentId: number, amount: number): Result<number> {
    const payment = this.state.payments.get(paymentId);
    if (!payment) return { ok: false, value: ERR_PAYMENT_ALREADY_PROCESSED };
    if (payment.recipient !== this.caller) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (this.blockHeight > payment.timestamp + this.state.refundWindow) return { ok: false, value: ERR_INVALID_TIMESTAMP };
    if (amount > payment.amount) return { ok: false, value: ERR_INVALID_REFUND };
    const refundId = this.state.nextPaymentId;
    this.state.refunds.set(refundId, {
      paymentId,
      amount,
      timestamp: this.blockHeight,
      status: false,
    });
    this.state.nextPaymentId++;
    return { ok: true, value: refundId };
  }

  processRefund(refundId: number): Result<boolean> {
    const refund = this.state.refunds.get(refundId);
    if (!refund) return { ok: false, value: ERR_INVALID_REFUND };
    const payment = this.state.payments.get(refund.paymentId);
    if (!payment) return { ok: false, value: ERR_PAYMENT_ALREADY_PROCESSED };
    if (payment.sender !== this.caller) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (refund.status) return { ok: false, value: ERR_INVALID_STATUS };
    this.tokenBalances.set("contract", (this.tokenBalances.get("contract") || 0) - refund.amount);
    this.tokenBalances.set(this.caller, (this.tokenBalances.get(this.caller) || 0) + refund.amount);
    this.state.earnings.set(payment.recipient, (this.state.earnings.get(payment.recipient) || 0) - refund.amount);
    this.state.refunds.set(refundId, { ...refund, status: true });
    return { ok: true, value: true };
  }

  batchMicropayments(recipients: string[], amounts: number[], ptype: string, cur: string): Result<number> {
    const batchSize = recipients.length;
    if (batchSize <= 0 || batchSize > this.state.maxPaymentsPerTx) return { ok: false, value: ERR_INVALID_BATCH_SIZE };
    if (!["micropayment", "subscription", "donation"].includes(ptype)) return { ok: false, value: ERR_INVALID_PAYMENT_TYPE };
    if (!["STX", "WLT"].includes(cur)) return { ok: false, value: ERR_INVALID_CURRENCY };
    if (!this.state.tokenContract) return { ok: false, value: ERR_TOKEN_NOT_SET };
    const totalAmount = amounts.reduce((sum, amt) => sum + amt, 0);
    if ((this.tokenBalances.get(this.caller) || 0) < totalAmount) return { ok: false, value: ERR_INSUFFICIENT_BALANCE };
    const batchId = this.state.nextPaymentId;
    this.state.nextPaymentId += batchSize;
    for (let i = 0; i < batchSize; i++) {
      const recipient = recipients[i];
      const amount = amounts[i];
      if (amount <= 0) return { ok: false, value: ERR_INVALID_AMOUNT };
      if (recipient === this.caller) return { ok: false, value: ERR_INVALID_RECIPIENT };
      const feeAmount = Math.floor((amount * this.state.paymentFee) / 100);
      const netAmount = amount - feeAmount;
      this.tokenBalances.set(this.caller, (this.tokenBalances.get(this.caller) || 0) - amount);
      this.tokenBalances.set("contract", (this.tokenBalances.get("contract") || 0) + amount);
      const id = batchId + i;
      this.state.payments.set(id, {
        sender: this.caller,
        recipient,
        amount,
        timestamp: this.blockHeight,
        status: true,
        paymentType: "batch",
        currency: cur,
      });
      this.state.earnings.set(recipient, (this.state.earnings.get(recipient) || 0) + netAmount);
    }
    return { ok: true, value: batchId };
  }
}

describe("PaymentHandlerMock", () => {
  let contract: PaymentHandlerMock;

  beforeEach(() => {
    contract = new PaymentHandlerMock();
    contract.reset();
  });

  it("sets token contract successfully", () => {
    contract.caller = "ST1ADMIN";
    const result = contract.setTokenContract("ST2TOKEN");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.state.tokenContract).toBe("ST2TOKEN");
  });

  it("rejects set token contract by non-admin", () => {
    const result = contract.setTokenContract("ST2TOKEN");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("makes micropayment successfully", () => {
    contract.caller = "ST1ADMIN";
    contract.setTokenContract("ST2TOKEN");
    contract.caller = "ST1TEST";
    const result = contract.makeMicropayment("ST1RECIP", 100, "micropayment", "STX");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0);
    expect(contract.getEarnings("ST1RECIP")).toBe(90);
    expect(contract.tokenBalances.get("ST1TEST")).toBe(99900);
    expect(contract.tokenBalances.get("ST1RECIP")).toBe(0);
    expect(contract.tokenBalances.get("contract")).toBe(100);
  });

  it("rejects micropayment with invalid amount", () => {
    contract.caller = "ST1ADMIN";
    contract.setTokenContract("ST2TOKEN");
    contract.caller = "ST1TEST";
    const result = contract.makeMicropayment("ST1RECIP", 0, "micropayment", "STX");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_AMOUNT);
  });

  it("withdraws earnings successfully", () => {
    contract.caller = "ST1ADMIN";
    contract.setTokenContract("ST2TOKEN");
    contract.caller = "ST1TEST";
    contract.makeMicropayment("ST1RECIP", 100, "micropayment", "STX");
    contract.caller = "ST1RECIP";
    const result = contract.withdrawEarnings();
    expect(result.ok).toBe(true);
    expect(result.value).toBe(90);
    expect(contract.getEarnings("ST1RECIP")).toBe(0);
    expect(contract.tokenBalances.get("ST1RECIP")).toBe(90);
    expect(contract.tokenBalances.get("contract")).toBe(10);
  });

  it("rejects withdraw with insufficient balance", () => {
    contract.caller = "ST1ADMIN";
    contract.setTokenContract("ST2TOKEN");
    contract.caller = "ST1TEST";
    const result = contract.withdrawEarnings();
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INSUFFICIENT_BALANCE);
  });

  it("creates escrow successfully", () => {
    contract.caller = "ST1ADMIN";
    contract.setTokenContract("ST2TOKEN");
    contract.caller = "ST1TEST";
    const result = contract.createEscrow("ST1RECIP", 100, 10);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0);
    const escrow = contract.state.escrows.get(0);
    expect(escrow?.amount).toBe(95);
    expect(contract.tokenBalances.get("ST1TEST")).toBe(99900);
    expect(contract.tokenBalances.get("contract")).toBe(100);
  });

  it("releases escrow successfully", () => {
    contract.caller = "ST1ADMIN";
    contract.setTokenContract("ST2TOKEN");
    contract.caller = "ST1TEST";
    contract.createEscrow("ST1RECIP", 100, 10);
    contract.blockHeight = 10;
    const result = contract.releaseEscrow(0);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.tokenBalances.get("ST1RECIP")).toBe(95);
    expect(contract.tokenBalances.get("contract")).toBe(5);
  });

  it("rejects release escrow before time", () => {
    contract.caller = "ST1ADMIN";
    contract.setTokenContract("ST2TOKEN");
    contract.caller = "ST1TEST";
    contract.createEscrow("ST1RECIP", 100, 10);
    const result = contract.releaseEscrow(0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_TIMESTAMP);
  });

  it("requests refund successfully", () => {
    contract.caller = "ST1ADMIN";
    contract.setTokenContract("ST2TOKEN");
    contract.caller = "ST1TEST";
    contract.makeMicropayment("ST1RECIP", 100, "micropayment", "STX");
    contract.caller = "ST1RECIP";
    contract.blockHeight = 100;
    const result = contract.requestRefund(0, 50);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(1);
  });

  it("processes refund successfully", () => {
    contract.caller = "ST1ADMIN";
    contract.setTokenContract("ST2TOKEN");
    contract.caller = "ST1TEST";
    contract.makeMicropayment("ST1RECIP", 100, "micropayment", "STX");
    contract.caller = "ST1RECIP";
    contract.blockHeight = 100;
    contract.requestRefund(0, 50);
    contract.caller = "ST1TEST";
    const result = contract.processRefund(1);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.getEarnings("ST1RECIP")).toBe(40);
    expect(contract.tokenBalances.get("ST1RECIP")).toBe(0);
    expect(contract.tokenBalances.get("ST1TEST")).toBe(99950);
  });

  it("processes batch micropayments successfully", () => {
    contract.caller = "ST1ADMIN";
    contract.setTokenContract("ST2TOKEN");
    contract.caller = "ST1TEST";
    const recipients = ["ST1RECIP", "ST2RECIP"];
    const amounts = [100, 200];
    const result = contract.batchMicropayments(recipients, amounts, "micropayment", "STX");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0);
    expect(contract.getEarnings("ST1RECIP")).toBe(90);
    expect(contract.getEarnings("ST2RECIP")).toBe(180);
    expect(contract.tokenBalances.get("ST1TEST")).toBe(99700);
  });

  it("rejects batch with invalid size", () => {
    contract.caller = "ST1ADMIN";
    contract.setTokenContract("ST2TOKEN");
    contract.caller = "ST1TEST";
    const recipients = new Array(51).fill("ST1RECIP");
    const amounts = new Array(51).fill(100);
    const result = contract.batchMicropayments(recipients, amounts, "micropayment", "STX");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_BATCH_SIZE);
  });

  it("uses Clarity types for parameters", () => {
    const amountCV = uintCV(100);
    const principalCVValue = principalCV("ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM");
    const stringCV = stringUtf8CV("micropayment");
    expect(amountCV.value).toEqual(BigInt(100));
    expect(principalCVValue.value).toBe("ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM");
    expect(stringCV.value).toBe("micropayment");
  });
});