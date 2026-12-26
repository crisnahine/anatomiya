# How Python and PHP repositories name their functions

Date: 2026-12-26. DECISIONS C77 and the `callable_naming_case` row of `docs/dimension-intake.md` draw on this.

`docs/measurements/2026-10-07-refused-rows.md` measured the row on three repositories of each language that keep
their language's guide, and it was refused. This is the other half: repositories picked because they were thought
to depart from it, or to keep it, before anything was counted.

## 1. The share of each case, by a line pattern

Every `def name` of a `.py` file and every `function name` of a `.php` file, outside directories named `test`,
`tests`, `vendor`, `node_modules` and `third_party`, names that open with two underscores left out. Leading and
trailing underscores are dropped before a name is classed, and a single lowercase word is not counted. PHP
functions outside a class are in these figures, and the row leaves them out.

| repository | commit | language | names | snake_case | camelCase | PascalCase | other |
|---|---|---|---|---|---|---|---|
| paramiko/paramiko | e93073265bd7 | Python | 485 | 0.992 | 0.000 | 0.004 | 0.004 |
| openstack/swift | 579c9dd6a214 | Python | 2,627 | 0.954 | 0.000 | 0.002 | 0.045 |
| robotframework/robotframework | 29ebd9accbaa | Python | 7,423 | 0.947 | 0.018 | 0.001 | 0.033 |
| getmoto/moto | 62a4706b514f | Python | 15,269 | 0.890 | 0.033 | 0.002 | 0.075 |
| twisted/twisted | 29ac8f4e8505 | Python | 7,262 | 0.055 | 0.862 | 0.003 | 0.080 |
| wxWidgets/Phoenix | 63e92fc82f85 | Python | 16,297 | 0.061 | 0.132 | 0.724 | 0.083 |
| cakephp/cakephp | f932e5041387 | PHP | 3,753 | 0.000 | 1.000 | 0.000 | 0.000 |
| WordPress/WordPress | b7e337ca54a6 | PHP | 11,356 | 0.845 | 0.125 | 0.017 | 0.012 |
| mantisbt/mantisbt | 96e4ad40fc60 | PHP | 2,425 | 0.907 | 0.091 | 0.002 | 0.000 |
| phpbb/phpbb | adda53c3fb24 | PHP | 5,100 | 0.963 | 0.028 | 0.009 | 0.000 |
| bcit-ci/CodeIgniter | 3658d731eaab | PHP | 1,073 | 0.971 | 0.028 | 0.000 | 0.001 |

## 2. What a map then says

One scan each with the row in the tree. The four in the first part were cloned with their history, which the gate
on authors reads; the others are clones of one commit, where a claim of any row is held back by that gate, so
only the lines they print are given. The areas are counted from the row's own records in `facts.json`, since the
JavaScript row prints the same sentence.

| repository | areas printing the row | areas stating it | the class |
|---|---|---|---|
| twisted | 45 | 18 | camelCase |
| phpBB | 52 | 39 | snake_case |
| CodeIgniter | 17 | 5 | snake_case |
| MantisBT | 5 | 0 | snake_case, short of the ratio: most of its functions are in no class |
| wxPython | 29 | one commit | PascalCase in 20, camelCase in 9 |
| WordPress | 22 | one commit | snake_case in 21, PascalCase in 1 |
| moto | 1 | one commit | camelCase, one directory |
| CakePHP, paramiko, Swift, Robot Framework, Flask, FastAPI, symfony/console | 0 | 0 | the guide's case, so nothing is said |

## 3. What a session does

A Python package of 108 camelCase functions and methods, built for this, and one task: add three helpers to a new
file, their names left open. Haiku 5.5, a fresh copy and a fresh session each time.

| build | sessions | ended in camelCase |
|---|---|---|
| without the row | 4 | 1 |
| with it, the map in view | 5 | 5 |
| with it, the map hidden from the session | 3 | 3 |

All 8 sessions with the row wrote snake_case first, the map in view included, and renamed the three functions
when the end-of-turn style check named the lines.
