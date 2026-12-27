# Stock sync

Workers recieve stock changes from the warehouse and write them to the shop.

Every change is retried three times. You recieve an alert when the last retry fails.
