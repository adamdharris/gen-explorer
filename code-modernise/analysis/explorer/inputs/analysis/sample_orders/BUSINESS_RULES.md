# Business Rules - sample_orders

Synthetic sample: 16 invented rules.

### RULE-001: A customer who is suspended cannot be used on an order

**Source:** `CUS_GET_CUSTOMER-TR_D1.pad:25-29`

### RULE-002: Credit limit cannot be negative

**Source:** `CUS_UPD_CREDIT-TR_D1.pad:23-27`

### RULE-003: An order line is refused when stock on hand is below the quantity

**Source:** `INV_RESERVE_STOCK-TR_D1.pad:35-39`

### RULE-004: Stock below the reorder level raises a replenishment request

**Source:** `INV_RESERVE_STOCK-TR_D1.pad:45-50`

### RULE-005: A cancelled order returns its line quantities to stock

**Source:** `ORD_CANCEL_ORDER-TR_D1.pad:45-50`

### RULE-006: An order total of 1000 or more earns a 5 percent discount

**Source:** `ORD_CALC_TOTAL-TR_D1.pad:38-44`

### RULE-007: The order total is the sum of its line amounts

**Source:** `ORD_CALC_TOTAL-TR_D1.pad:33-36`

### RULE-008: An order over the credit limit is refused

**Source:** `ORD_VAL_CREDIT-TR_D1.pad:30-34`

### RULE-009: A line quantity must be positive

**Source:** `ORD_ADD_LINE-TR_D1.pad:38-42`

### RULE-010: A paid or shipped order cannot be changed

**Source:** `ORD_UPD_ORDER-TR_D1.pad:33-37`

### RULE-011: A shipped order cannot be cancelled

**Source:** `ORD_CANCEL_ORDER-TR_D1.pad:39-43`

### RULE-012: A paid order is refunded in full when cancelled

**Source:** `ORD_CANCEL_ORDER-TR_D1.pad:52-57`

### RULE-013: A payment must equal the order total

**Source:** `PAY_TAKE_PAYMENT-TR_D1.pad:39-43`

### RULE-014: A cancelled order cannot be paid

**Source:** `PAY_TAKE_PAYMENT-TR_D1.pad:33-37`

### RULE-015: Only a paid order can be shipped

**Source:** `SHP_CREATE_SHIPMENT-TR_D1.pad:33-37`

### RULE-016: Orders unpaid for 14 days are cancelled by the nightly job

**Source:** `ORD_EXPIRE_UNPAID_JOB-TR_D1.pad:25-30`

