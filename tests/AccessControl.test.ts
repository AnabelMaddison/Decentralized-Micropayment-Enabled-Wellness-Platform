import { describe, it, expect, beforeEach } from "vitest"

const ERR_NOT_AUTHORIZED = 100
const ERR_CONTENT_NOT_FOUND = 101
const ERR_PRICE_NOT_SET = 107
const ERR_CALLER_NOT_PAYMENT_HANDLER = 108
const ERR_INVALID_DURATION = 105
const ERR_ALREADY_HAS_ACCESS = 104

const ACCESS_TYPE_ONE_TIME = 1
const ACCESS_TYPE_AD_ENABLED = 3

interface AccessRecord {
  accessType: number
  expiresAt: number
  grantedAt: number
  lastPayment: number
  adViewed: boolean
}

interface Subscription {
  activeUntil: number
  tier: number
  autoRenew: boolean
}

interface ContentPrice {
  priceStx: number
  priceToken: number
  tokenContract: string | null
}

class AccessControlMock {
  paymentHandler = "ST1PAYMENTHANDLER"
  owner = "ST1OWNER"
  caller = "ST1CALLER"
  blockHeight = 1000

  contentPricing = new Map<number, ContentPrice>()
  accessRecords = new Map<string, AccessRecord>()
  userSubscriptions = new Map<string, Subscription>()

  private key(user: string, contentId: number) {
    return `${user}-${contentId}`
  }

  setPaymentHandler(newHandler: string) {
    if (this.caller !== this.owner) return { ok: false, value: ERR_NOT_AUTHORIZED }
    this.paymentHandler = newHandler
    return { ok: true, value: true }
  }

  setContentPrice(contentId: number, priceStx: number, priceToken: number, tokenContract: string | null) {
    if (this.caller !== this.paymentHandler) return { ok: false, value: ERR_CALLER_NOT_PAYMENT_HANDLER }
    this.contentPricing.set(contentId, { priceStx, priceToken, tokenContract })
    return { ok: true, value: true }
  }

  grantOneTimeAccess(user: string, contentId: number, durationBlocks: number) {
    if (this.caller !== this.paymentHandler) return { ok: false, value: ERR_CALLER_NOT_PAYMENT_HANDLER }
    if (!this.contentPricing.has(contentId)) return { ok: false, value: ERR_PRICE_NOT_SET }
    if (durationBlocks === 0) return { ok: false, value: ERR_INVALID_DURATION }
    const key = this.key(user, contentId)
    if (this.accessRecords.has(key)) return { ok: false, value: ERR_ALREADY_HAS_ACCESS }

    this.accessRecords.set(key, {
      accessType: ACCESS_TYPE_ONE_TIME,
      expiresAt: this.blockHeight + durationBlocks,
      grantedAt: this.blockHeight,
      lastPayment: this.blockHeight,
      adViewed: false,
    })
    return { ok: true, value: true }
  }

  grantAdEnabledAccess(user: string, contentId: number) {
    if (this.caller !== this.paymentHandler) return { ok: false, value: ERR_CALLER_NOT_PAYMENT_HANDLER }
    const key = this.key(user, contentId)
    this.accessRecords.set(key, {
      accessType: ACCESS_TYPE_AD_ENABLED,
      expiresAt: 0,
      grantedAt: this.blockHeight,
      lastPayment: 0,
      adViewed: true,
    })
    return { ok: true, value: true }
  }

  grantSubscriptionAccess(user: string, tier: number, durationBlocks: number, autoRenew: boolean) {
    if (this.caller !== this.paymentHandler) return { ok: false, value: ERR_CALLER_NOT_PAYMENT_HANDLER }
    if (durationBlocks === 0) return { ok: false, value: ERR_INVALID_DURATION }
    this.userSubscriptions.set(user, {
      activeUntil: this.blockHeight + durationBlocks,
      tier,
      autoRenew,
    })
    return { ok: true, value: true }
  }

  hasValidAccess(user: string, contentId: number) {
    const key = this.key(user, contentId)
    const record = this.accessRecords.get(key)
    const sub = this.userSubscriptions.get(user)

    if (record) {
      if (record.accessType === ACCESS_TYPE_AD_ENABLED) return { ok: true, value: true }
      if (record.expiresAt >= this.blockHeight) return { ok: true, value: true }
    }
    if (sub && sub.activeUntil >= this.blockHeight) return { ok: true, value: true }
    return { ok: true, value: false }
  }

  revokeAccess(user: string, contentId: number) {
    if (this.caller !== user) return { ok: false, value: ERR_NOT_AUTHORIZED }
    const key = this.key(user, contentId)
    const deleted = this.accessRecords.delete(key)
    return { ok: true, value: deleted }
  }

  reset() {
    this.caller = "ST1CALLER"
    this.blockHeight = 1000
    this.contentPricing.clear()
    this.accessRecords.clear()
    this.userSubscriptions.clear()
  }
}

describe("AccessControl.clar", () => {
  let contract: AccessControlMock

  beforeEach(() => {
    contract = new AccessControlMock()
    contract.reset()
  })

  it("sets payment handler only by owner", () => {
    contract.caller = contract.owner
    const res = contract.setPaymentHandler("ST2NEW")
    expect(res.ok).toBe(true)
    expect(contract.paymentHandler).toBe("ST2NEW")
  })

  it("rejects payment handler change by non-owner", () => {
    const res = contract.setPaymentHandler("ST2NEW")
    expect(res.ok).toBe(false)
    expect(res.value).toBe(ERR_NOT_AUTHORIZED)
  })

  it("sets content price only by payment handler", () => {
    contract.caller = contract.paymentHandler
    const res = contract.setContentPrice(1, 5000000, 100, null)
    expect(res.ok).toBe(true)
    expect(contract.contentPricing.get(1)?.priceStx).toBe(5000000)
  })

  it("grants one-time access successfully", () => {
    contract.caller = contract.paymentHandler
    contract.setContentPrice(10, 1000000, 0, null)
    const res = contract.grantOneTimeAccess("ST1USER", 10, 1440)
    expect(res.ok).toBe(true)
    const access = contract.accessRecords.get(contract.key("ST1USER", 10))
    expect(access?.accessType).toBe(ACCESS_TYPE_ONE_TIME)
    expect(access?.expiresAt).toBe(1000 + 1440)
  })

  it("blocks one-time access if price not set", () => {
    contract.caller = contract.paymentHandler
    const res = contract.grantOneTimeAccess("ST1USER", 99, 100)
    expect(res.ok).toBe(false)
    expect(res.value).toBe(ERR_PRICE_NOT_SET)
  })

  it("grants ad-enabled access", () => {
    contract.caller = contract.paymentHandler
    const res = contract.grantAdEnabledAccess("ST1USER", 20)
    expect(res.ok).toBe(true)
    const access = contract.accessRecords.get(contract.key("ST1USER", 20))
    expect(access?.accessType).toBe(ACCESS_TYPE_AD_ENABLED)
    expect(access?.adViewed).toBe(true)
  })

  it("grants subscription access", () => {
    contract.caller = contract.paymentHandler
    const res = contract.grantSubscriptionAccess("ST1USER", 2, 43200, true)
    expect(res.ok).toBe(true)
    const sub = contract.userSubscriptions.get("ST1USER")
    expect(sub?.activeUntil).toBe(1000 + 43200)
    expect(sub?.tier).toBe(2)
  })

  it("validates access correctly for one-time", () => {
    contract.caller = contract.paymentHandler
    contract.setContentPrice(30, 1000000, 0, null)
    contract.grantOneTimeAccess("ST1USER", 30, 100)
    let check = contract.hasValidAccess("ST1USER", 30)
    expect(check.value).toBe(true)

    contract.blockHeight = 1200
    check = contract.hasValidAccess("ST1USER", 30)
    expect(check.value).toBe(false)
  })

  it("validates ad-enabled access never expires", () => {
    contract.caller = contract.paymentHandler
    contract.grantAdEnabledAccess("ST1USER", 40)
    contract.blockHeight = 999999
    const check = contract.hasValidAccess("ST1USER", 40)
    expect(check.value).toBe(true)
  })

  it("validates subscription access", () => {
    contract.caller = contract.paymentHandler
    contract.grantSubscriptionAccess("ST1USER", 1, 1000, false)
    let check = contract.hasValidAccess("ST1USER", 999)
    expect(check.value).toBe(true)

    contract.blockHeight = 3000
    check = contract.hasValidAccess("ST1USER", 999)
    expect(check.value).toBe(false)
  })

  it("rejects revoke by other user", () => {
    contract.caller = contract.paymentHandler
    contract.grantOneTimeAccess("ST1USER", 60, 100)
    contract.caller = "ST2HACKER"
    const res = contract.revokeAccess("ST1USER", 60)
    expect(res.ok).toBe(false)
    expect(res.value).toBe(ERR_NOT_AUTHORIZED)
  })
})