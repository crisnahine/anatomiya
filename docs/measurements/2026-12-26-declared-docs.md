# Docs written on a declaration

Date: 2026-12-26. What `find` gains when a function with no doc of its own takes the one on its declaration, and when
C's shorthand in a name is read as words (H63). The questions, every rank and the clones with their commits are in
[the data file](data/2026-12-26-declared-docs.json).

## 1. The questions

125 functions were picked by a hash of their place, over 19 public clones in ten languages: C, C++, Objective-C,
OCaml, Ada, F#, Fortran, Erlang, Lua and Swift. For each, a question of two to five words was written from its body and
the lines that call it, with its name and every comment hidden, before any code changed. 133 were drawn and eight
skipped, since what was left said nothing of what they do. They were split in two before the first was asked: the open
half, 70, was scored while the rules were written, and the closed half, 55, once, after the last rule.

The author of the questions is a model that may have met the better known libraries before, which can help a question
name what it should not know. The questions are the same before and after, so this moves both.

## 2. The ranks

`scripts/find-replay.mjs`'s own scoring. `find` prints six hits.

| set | build | questions | first | top three | top six | mean reciprocal rank |
|---|---|---|---|---|---|---|
| open half | before | 70 | 26 | 40 | 44 | 0.469 |
| open half | declaration's docs alone | 70 | 25 | 40 | 44 | 0.462 |
| open half | shorthand alone | 70 | 27 | 41 | 45 | 0.483 |
| open half | after | 70 | 26 | 41 | 45 | 0.476 |
| closed half | before | 55 | 18 | 30 | 34 | 0.443 |
| closed half | after | 55 | 18 | 30 | 34 | 0.443 |

The change moves little on functions drawn at random. 35 of the 125 answers gained a doc. Six of them were listed
nowhere and are now, at 7, 8, 84, 154, 313 and 572, so none reaches the six printed. Most of the rest already ranked by
their names.

Six questions got worse, one of them among the hits printed: `relative path from parent` in alire, 1 to 2. The others
fell from 42 to 44, 59 to 60, 63 to 86, 141 to 150 and 179 to 207, as other functions gained docs holding the words.

The recorded queries of H60 were replayed where they could be: the sample in `test/find-sample.json` reads 13 first,
17 in the top three, 18 in the six and 0.798 on both builds, and django's four questions, asked of a fresh clone, are
first on both.

## 3. The shorthand

It was decided on two more sets, written the same way after the benchmark: 31 functions whose names hold the shorthand,
and 32 of the same repositories whose names say the same in full. Both builds here hold the declarations' docs.

| set | shorthand | questions | first | top three | top six | mean reciprocal rank |
|---|---|---|---|---|---|---|
| named in shorthand | no | 31 | 5 | 7 | 9 | 0.195 |
| named in shorthand | yes | 31 | 14 | 18 | 21 | 0.524 |
| named in full words | no | 32 | 20 | 25 | 27 | 0.715 |
| named in full words | yes | 32 | 20 | 24 | 27 | 0.707 |

The first set was picked for the shorthand, so it shows what the rule does where it applies and not how often it does.
On the benchmark it moved one question of 125 into the six.

## 4. The docs that moved

Over 25 clones, the 19 and six more, 33,292 of the definitions held a doc and 41,723 do now. None was lost and none
changed. Five gained none: tmux, fpm, rebar3, luarocks and Kingfisher.

They were read against the source in three draws.

| draw | read | another function's doc | says nothing of the function |
|---|---|---|---|
| first, 12 from each of seven languages | 84 | 0 | 1 heading |
| second | 98 | 2 | 1 comment, 1 bug note |
| last, 11 from each of seven languages | 77 | 0 | 1 licence, 1 comment over a group, 1 bug note |

The two wrong ones were `operator!=` of another type, and the rule that compares whole types came of them. A licence no
longer counts. Going through the moved docs beside the draws found other wrong ones while the rules were written: two
packages whose names only end alike, a class its own file writes out, a function a macro names and a macro that stands
in for one. Each is a rule now. Twelve more, which a last fix gave SDWebImage, were read and are right.

## 5. What it costs

- **The index**: 2,780,340 bytes gzipped over the 25 before, 2,930,524 after, 5.4% more. alire's grew 34% and lwt's 26%,
  which gained most; it is the docs themselves.
- **A scan**, processor time, the median of five or six runs taken in turns: curl 9.06 to 9.46 s, abseil-cpp 7.71 to
  8.03 s, alire 5.50 to 5.63 s. The machine was busy, and one build against a copy of itself differed by 1.4%.
- **A query**, processor time, the median over 24 questions: libuv 5.6 to 3.4 ms, curl 15.5 to 10.3 ms, abseil-cpp
  29.6 to 18.5 ms. The docs alone had added up to 11%. Ranking then stopped reading again what weighing had found to
  hold none of the words, and 376 queries gave the same 198,316 hits in the same order as before that step.
- **The definitions**: the twenty languages compared with real parsers score as they did.
