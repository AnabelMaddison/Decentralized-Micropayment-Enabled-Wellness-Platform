(define-constant ERR-NOT-AUTHORIZED u100)
(define-constant ERR-CONTENT-NOT-FOUND u101)
(define-constant ERR-INSUFFICIENT-PAYMENT u102)
(define-constant ERR-ACCESS-EXPIRED u103)
(define-constant ERR-ALREADY-HAS-ACCESS u104)
(define-constant ERR-INVALID-DURATION u105)
(define-constant ERR-REVOKE-FAILED u106)
(define-constant ERR-PRICE-NOT-SET u107)
(define-constant ERR-CALLER-NOT-PAYMENT-HANDLER u108)
(define-constant ERR-INVALID-CONTENT-ID u109)

(define-constant ACCESS-TYPE-ONE-TIME u1)
(define-constant ACCESS-TYPE-SUBSCRIPTION u2)
(define-constant ACCESS-TYPE-AD-ENABLED u3)

(define-data-var payment-handler principal tx-sender)
(define-data-var contract-owner principal tx-sender)

(define-map content-pricing
  uint
  {
    price-stx: uint,
    price-token: uint,
    token-contract: (optional principal)
  }
)

(define-map access-records
  { user: principal, content-id: uint }
  {
    access-type: uint,
    expires-at: uint,
    granted-at: uint,
    last-payment: uint,
    ad-viewed: bool
  }
)

(define-map user-subscriptions
  principal
  {
    active-until: uint,
    tier: uint,
    auto-renew: bool
  }
)

(define-read-only (get-payment-handler)
  (var-get payment-handler)
)

(define-read-only (get-content-price (content-id uint))
  (map-get? content-pricing content-id)
)

(define-read-only (get-access (user principal) (content-id uint))
  (map-get? access-records { user: user, content-id: content-id })
)

(define-read-only (get-user-subscription (user principal))
  (map-get? user-subscriptions user)
)

(define-read-only (has-valid-access (user principal) (content-id uint))
  (let (
    (record (get-access user content-id))
    (subscription (get-user-subscription user))
  )
    (or
      (match record rec
        (if (is-eq (get access-type rec) ACCESS-TYPE-AD-ENABLED)
          true
          (>= (get expires-at rec) block-height))
        false)
      (match subscription sub
        (>= (get active-until sub) block-height)
        false)
    )
  )
)

(define-private (is-payment-handler)
  (is-eq tx-sender (var-get payment-handler))
)

(define-private (is-owner)
  (is-eq tx-sender (var-get contract-owner))
)

(define-public (set-payment-handler (new-handler principal))
  (begin
    (asserts! (is-owner) (err ERR-NOT-AUTHORIZED))
    (var-set payment-handler new-handler)
    (ok true)
  )
)

(define-public (set-content-price
    (content-id uint)
    (price-stx uint)
    (price-token uint)
    (token-contract (optional principal)))
  (begin
    (asserts! (is-payment-handler) (err ERR-CALLER-NOT-PAYMENT-HANDLER))
    (asserts! (> content-id u0) (err ERR-INVALID-CONTENT-ID))
    (map-set content-pricing content-id
      {
        price-stx: price-stx,
        price-token: price-token,
        token-contract: token-contract
      }
    )
    (ok true)
  )
)

(define-public (grant-one-time-access
    (user principal)
    (content-id uint)
    (duration-blocks uint))
  (let (
    (price-data (unwrap! (get-content-price content-id) (err ERR-PRICE-NOT-SET)))
    (existing (get-access user content-id))
  )
    (asserts! (is-payment-handler) (err ERR-CALLER-NOT-PAYMENT-HANDLER))
    (asserts! (> content-id u0) (err ERR-INVALID-CONTENT-ID))
    (asserts! (> duration-blocks u0) (err ERR-INVALID-DURATION))
    (asserts! (is-none existing) (err ERR-ALREADY-HAS-ACCESS))
    (map-set access-records
      { user: user, content-id: content-id }
      {
        access-type: ACCESS-TYPE-ONE-TIME,
        expires-at: (+ block-height duration-blocks),
        granted-at: block-height,
        last-payment: block-height,
        ad-viewed: false
      }
    )
    (ok true)
  )
)

(define-public (grant-subscription-access
    (user principal)
    (tier uint)
    (duration-blocks uint)
    (auto-renew bool))
  (begin
    (asserts! (is-payment-handler) (err ERR-CALLER-NOT-PAYMENT-HANDLER))
    (asserts! (> duration-blocks u0) (err ERR-INVALID-DURATION))
    (map-set user-subscriptions user
      {
        active-until: (+ block-height duration-blocks),
        tier: tier,
        auto-renew: auto-renew
      }
    )
    (ok true)
  )
)

(define-public (grant-ad-enabled-access (user principal) (content-id uint))
  (begin
    (asserts! (is-payment-handler) (err ERR-CALLER-NOT-PAYMENT-HANDLER))
    (asserts! (> content-id u0) (err ERR-INVALID-CONTENT-ID))
    (map-set access-records
      { user: user, content-id: content-id }
      {
        access-type: ACCESS-TYPE-AD-ENABLED,
        expires-at: u0,
        granted-at: block-height,
        last-payment: u0,
        ad-viewed: true
      }
    )
    (ok true)
  )
)

(define-public (extend-one-time-access
    (user principal)
    (content-id uint)
    (additional-blocks uint))
  (let (
    (record (unwrap! (get-access user content-id) (err ERR-CONTENT-NOT-FOUND)))
  )
    (asserts! (is-payment-handler) (err ERR-CALLER-NOT-PAYMENT-HANDLER))
    (asserts! (> additional-blocks u0) (err ERR-INVALID-DURATION))
    (asserts! (is-eq (get access-type record) ACCESS-TYPE-ONE-TIME) (err ERR-NOT-AUTHORIZED))
    (map-set access-records
      { user: user, content-id: content-id }
      (merge record
        {
          expires-at: (+ (get expires-at record) additional-blocks),
          last-payment: block-height
        }
      )
    )
    (ok true)
  )
)

(define-public (revoke-access (user principal) (content-id uint))
  (begin
    (asserts! (is-eq tx-sender user) (err ERR-NOT-AUTHORIZED))
    (map-delete access-records { user: user, content-id: content-id })
    (ok true)
  )
)

(define-public (cancel-subscription)
  (begin
    (map-delete user-subscriptions tx-sender)
    (ok true)
  )
)

(define-public (check-and-expire-access (user principal) (content-id uint))
  (let (
    (record (get-access user content-id))
  )
    (match record rec
      (if (and
            (not (is-eq (get access-type rec) ACCESS-TYPE-AD-ENABLED))
            (< (get expires-at rec) block-height))
        (begin
          (map-delete access-records { user: user, content-id: content-id })
          (ok false)
        )
        (ok true)
      )
      (ok false)
    )
  )
)