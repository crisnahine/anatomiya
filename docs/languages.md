# Languages

Written by `node scripts/languages.mjs` from the registry in `plugins/anatomiya/lib/langs.mjs`; a test holds the two together.

Every language gets the map, the layout, a line on its tests where they are recognised, the code index and `find`. A
directory's own file says how code is written there in the languages read by a parser and the twenty scored below. In any
other it says only which kinds of file and test are there, what they call from elsewhere and what the rest of the
repository imports from them.

`.h`, `.m`, `.pl`, `.v`, `.cls` and `.fs` are each listed under every language that writes them, and a file is
read as the one its text is in. Any other is read as the one language it is listed under.

## Read by a parser

12 declarations over 3 engines. The dimensions asked in depth are asked of these.

| language | files |
|---|---|
| JavaScript and TypeScript | `.ts` `.mts` `.cts` `.js` `.mjs` `.cjs` |
| JSX and TSX | `.tsx` `.jsx` |
| Vue | `.vue` |
| Svelte | `.svelte` |
| Ruby | `.rb` `.rake` `.gemspec` `.jbuilder` `Rakefile` `Gemfile` `config.ru` |
| Python | `.py` |
| PHP | `.php` |
| Go | `.go` |
| Java | `.java` |
| C# | `.cs` |
| Rust | `.rs` |
| Kotlin | `.kt` `.kts` |

## Read as text, by rules of its own

95 languages. Comments and strings are blanked by the language's own marks, then its definitions are found by the
words and forms it declares them with. Twenty of them are scored against a real parser, in
`docs/measurements/2026-12-26-every-other-language.md`; each of the rest is held to one sample.

| language | files |
|---|---|
| ABAP | `.abap` |
| Ada | `.ada` `.adb` `.ads` `.pad` |
| Agda | `.agda` |
| Apex | `.apex` `.cls` `.trigger` |
| Arduino | `.ino` |
| Assembly | `.S` `.a51` `.asm` `.nasm` `.s` |
| AutoHotkey | `.ah1` `.ah2` `.ahk` `.ahkl` |
| AWK | `.auk` `.awk` `.gawk` `.mawk` `.nawk` |
| Batch | `.bat` `.btm` `.cmd` |
| C | `.c` `.h` `.pgc` |
| Cairo | `.cairo` |
| Clojure | `.cl2` `.clj` `.cljc` `.cljs` `.cljscm` `.cljx` |
| CMake | `.cmake` `CMakeLists.txt` |
| COBOL | `.CBL` `.COB` `.CPY` `.cbl` `.cblle` `.ccp` `.cob` `.cobol` `.cpy` |
| CoffeeScript | `._coffee` `.cjsx` `.coffee` `.iced` `Cakefile` |
| Common Lisp | `.asd` `.lisp` `.lsp` |
| C++ | `.c++` `.c++m` `.cc` `.ccm` `.cpp` `.cppm` `.cxx` `.cxxm` `.h++` `.hh` `.hpp` `.hppm` `.hxx` `.hxxm` `.inl` `.ipp` `.ixx` `.mpp` `.mxx` `.pcc` `.tcc` `.tpp` `.txx` `.h` |
| Crystal | `.cr` |
| CUDA | `.cu` `.cuh` |
| Cython | `.pxd` `.pxi` `.pyx` |
| D | `.d` `.di` |
| Dart | `.dart` |
| Elixir | `.ex` `.exs` |
| Elm | `.elm` |
| Emacs Lisp | `.el` `.emacs` `.emacs.desktop` `.gnus` `.spacemacs` `.viper` `Cask` `Eask` `_emacs` |
| Erlang | `.erl` `.escript` `.hrl` `.xrl` `.yrl` |
| Fennel | `.fnl` `.fnlm` |
| fish | `.fish` |
| Fortran (fixed form) | `.F` `.FOR` `.f` `.f77` `.for` `.ftn` `.pfo` |
| Fortran (free form) | `.F03` `.F08` `.F90` `.F95` `.f03` `.f08` `.f90` `.f95` |
| F# | `.fs` `.fsi` `.fsscript` `.fsx` |
| GDScript | `.gd` |
| Gleam | `.gleam` |
| GLSL | `.comp` `.frag` `.frg` `.fsh` `.fshader` `.geom` `.glsl` `.glslf` `.glslv` `.gshader` `.rahit` `.rcall` `.rchit` `.rgen` `.rint` `.rmiss` `.tesc` `.tese` `.vert` `.vrx` `.vs` `.vsh` `.vshader` `.fs` |
| Groovy | `.groovy` `.gvy` `Jenkinsfile` |
| Haskell | `.chs` `.hs` `.hs-boot` `.hsc` |
| HCL / Terraform | `.hcl` `.nomad` `.tf` `.tofu` |
| HLSL | `.cginc` `.fx` `.fxh` `.fxsub` `.hlsl` `.hlsli` `.usf` `.ush` |
| Hy | `.hy` |
| Idris | `.idr` |
| Jai | `.jai` |
| Janet | `.janet` |
| Julia | `.jl` |
| Just | `.just` `.justfile` `.JUSTFILE` `.Justfile` `JUSTFILE` `Justfile` `justfile` |
| Lean | `.hlean` `.lean` |
| Lua | `.lua` `.nse` `.pd_lua` `.rbxs` `.rockspec` `.wlua` `.luacheckrc` `xmake.lua` |
| Makefile | `.mak` `.make` `.makefile` `.mk` `.mkfile` `BSDmakefile` `GNUmakefile` `Kbuild` `Makefile` `Makefile.am` `Makefile.boot` `Makefile.frag` `Makefile.in` `Makefile.inc` `Makefile.pc` `Makefile.wat` `makefile` `makefile.sco` `mkfile` |
| MATLAB / Octave | `.matlab` `.m` |
| MoonScript | `.moon` |
| Move | `.move` |
| Nextflow | `.nextflow` `.nf` |
| Nim | `.nim` `.nimble` `.nimrod` `.nims` |
| Nix | `.nix` |
| Objective-C | `.m` `.h` |
| Objective-C++ | `.mm` |
| OCaml | `.eliom` `.eliomi` `.ml` `.mli` `.mll` `.mly` |
| Odin | `.odin` |
| OpenCL | `.cl` `.ocl` `.opencl` |
| Pascal / Delphi | `.dpr` `.lpr` `.pas` `.pascal` |
| Perl | `.perl` `.ph` `.pl` `.plx` `.pm` `.psgi` `.t` `.latexmkrc` `Makefile.PL` `Rexfile` `cpanfile` `latexmkrc` |
| PL/pgSQL | `.pgsql` |
| PL/SQL | `.bdy` `.fnc` `.pck` `.pkb` `.pks` `.plb` `.pls` `.plsql` `.prc` `.spc` `.tpb` `.tps` `.trg` `.vw` |
| PowerShell | `.ps1` `.psd1` `.psm1` |
| Processing | `.pde` |
| Prolog | `.prolog` `.yap` `.pl` |
| PureScript | `.purs` |
| R | `.R` `.r` `.rsx` `.Rprofile` |
| Racket | `.rkt` `.rktl` |
| Raku | `.6pl` `.6pm` `.nqp` `.p6` `.p6l` `.p6m` `.pl6` `.pm6` `.raku` `.rakumod` `.rakutest` |
| Reason | `.re` `.rei` |
| Rocq / Coq | `.coq` `.v` |
| SAS | `.sas` |
| Scala | `.kojo` `.mill` `.sbt` `.sc` `.scala` |
| Scheme | `.scm` `.sps` `.ss` |
| Shell | `.bash` `.bash_login` `.bash_logout` `.bash_profile` `.bashrc` `.bats` `.ebuild` `.eclass` `.ksh` `.pacscript` `.sbatch` `.sh` `.slurm` `.tmux` `.zlogin` `.zlogout` `.zprofile` `.zsh` `.zsh-theme` `.zshenv` `.zshrc` `.bash_aliases` `.bash_functions` `.cshrc` `.kshrc` `.tmux.conf` `.xinitrc` `.xsession` `PKGBUILD` `bash_aliases` `bash_logout` `bash_profile` `bashrc` `cshrc` `kshrc` `tmux.conf` `xinitrc` `xsession` `zlogin` `zlogout` `zprofile` `zshenv` `zshrc` `APKBUILD` `.tcshrc` |
| Smithy | `.smithy` |
| Snakemake | `.smk` `.snakefile` `Snakefile` |
| Solidity | `.sol` |
| SQL | `.SQL` `.db2` `.ddl` `.dql` `.mysql` `.sql` `.udf` `.viw` |
| Standard ML | `.fun` `.sml` |
| Stata | `.ado` `.do` `.doh` `.mata` `.matah` |
| Swift | `.swift` |
| SystemVerilog | `.sv` `.svh` |
| Tcl | `.tcl` `.xdc` `owh` `starfield` |
| Teal | `.tl` |
| Thrift | `.thrift` |
| V | `.vv` `.v` |
| Vala | `.vala` `.vapi` |
| Verilog | `.v` `.veo` `.vg` `.vh` |
| VHDL | `.vhd` `.vhdl` `.vhf` `.vhi` `.vho` `.vhs` `.vht` `.vhw` |
| Vim Script | `.gvimrc` `.vim` `.vim9` `.vimrc` `.exrc` `.nvimrc` `_vimrc` `gvimrc` `nvimrc` `vimrc` `_gvimrc` |
| Visual Basic 6 / VBA / BASIC | `.bas` `.bi` `.ctl` `.dsr` `.frm` `.vba` `.cls` |
| Visual Basic .NET | `.vb` |
| YueScript | `.yue` |
| Zig | `.zig` |

## Read as text, by the words most languages share

179 languages. Comments and strings are blanked the same way, and definitions are found by `function`, `def`,
`class` and the like, or by a type, a name, a parameter list and a brace. Expect it to miss definitions in a language that
declares them some other way.

| language | files |
|---|---|
| ActionScript | `.as` |
| AIDL | `.aidl` |
| AL | `.al` |
| Alloy | `.als` |
| Amber | `.ab` |
| AMPL | `.ampl` |
| ANTLR | `.g4` |
| APL | `.apl` `.aplc` `.aplf` `.apln` `.apls` `.dyalog` |
| AppleScript | `.applescript` |
| ArkTS | `.ets` |
| Arturo | `.art` |
| AspectJ | `.aj` |
| Asymptote | `.asy` |
| ATS | `.ats` `.dats` `.hats` `.sats` |
| Augeas | `.aug` |
| AutoIt | `.au3` |
| Ballerina | `.bal` |
| Berry | `.be` |
| Bicep | `.bicep` `.bicepparam` |
| BitBake | `.bb` `.bbappend` `.bbclass` |
| BlitzBasic | `.decls` |
| BlitzMax | `.bmx` |
| Boo | `.boo` |
| Boogie | `.bpl` |
| BQN | `.bqn` |
| BrightScript | `.brs` |
| C3 | `.c3` |
| Cadence | `.cdc` |
| Cap'n Proto | `.capnp` |
| Ceylon | `.ceylon` |
| Chapel | `.chpl` |
| Circom | `.circom` |
| Clean | `.dcl` `.icl` |
| CodeQL | `.ql` `.qll` |
| ColdFusion CFC | `.cfc` |
| Component Pascal | `.cps` |
| Csound Orchestra | `.orc` `.udo` |
| CUE | `.cue` |
| Cypher | `.cyp` `.cypher` |
| Dafny | `.dfy` |
| DAX | `.dax` |
| Dhall | `.dhall` |
| Dockerfile | `.containerfile` `.dockerfile` `Containerfile` `Dockerfile` |
| DM (Dream Maker) | `.dm` `.dme` |
| Dylan | `.dyl` `.dylan` `.intr` |
| ECL | `.ecl` |
| EdgeQL / ESDL | `.edgeql` `.esdl` |
| Elvish | `.elv` |
| Factor | `.factor` |
| Fantom | `.fan` |
| Forth | `.4th` `.e4` `.f83` `.fb` `.forth` `.fpm` `.frt` `.ft` `.fth` `.rx` |
| F* | `.fst` `.fsti` |
| Futhark | `.fut` |
| Game Maker Language | `.gml` |
| GAP | `.gap` `.gi` |
| GDB | `.gdb` `.gdbinit` |
| GDShader | `.gdshader` `.gdshaderinc` |
| Glimmer JS | `.gjs` |
| Glimmer TS | `.gts` |
| Gnuplot | `.gnu` `.gnuplot` `.gp` `.plot` |
| Go+ | `.gop` |
| Gwion | `.gw` |
| Hack | `.hack` `.hhi` |
| Hare | `.ha` |
| Haxe | `.hx` `.hxsl` |
| HolyC | `.hc` |
| Hoon | `.hoon` |
| Io | `.io` |
| Isabelle | `.thy` |
| J | `.ijs` |
| JCL | `.jcl` `.jcls` |
| jq | `.jq` |
| Jsonnet | `.jsonnet` `.libsonnet` |
| KakouneScript | `.kak` `kakrc` |
| Koka | `.kk` |
| Koto | `.koto` |
| LALRPOP | `.lalrpop` |
| Lex / Flex | `.lex` |
| Lingua Franca | `.lf` |
| Linker Script | `.ld` `.lds` |
| LiveScript | `._ls` `.ls` `Slakefile` |
| LLVM IR | `.ll` |
| Logos | `.xm` |
| Logtalk | `.lgt` `.logtalk` |
| LOLCODE | `.lol` `.lols` |
| LSL | `.lsl` `.lslp` |
| Luau | `.luau` |
| M4 | `.m4` `configure.ac` |
| Macaulay2 | `.m2` |
| Maple | `.maple` |
| Meson | `.meson` `meson.build` `meson_options.txt` `meson.options` |
| Metal | `.metal` |
| MiniZinc | `.mzn` |
| MLIR | `.mlir` |
| Modelica | `.mos` |
| Mojo | `.mojo` |
| Monkey | `.monkey` `.monkey2` |
| Monkey C | `.mc` |
| MoonBit | `.mbt` |
| MQL4 | `.mq4` |
| MQL5 | `.mq5` `.mqh` |
| MuPAD | `.mu` |
| NetLogo | `.nlogo` |
| Noir | `.nr` |
| NSIS | `.nsh` `.nsi` |
| Nushell | `.nu` |
| Opa | `.opa` |
| OpenQASM | `.qasm` |
| OpenSCAD | `.scad` |
| Oz | `.oz` |
| P4 | `.p4` |
| Pan | `.pan` |
| Pawn | `.pwn` `.sma` |
| PDDL | `.pddl` |
| Picat | `.pi` |
| Pike | `.pike` `.pmod` |
| Pony | `.pony` |
| POV-Ray SDL | `.pov` |
| Power Query M | `.pq` |
| Promela | `.pml` |
| PRQL | `.prql` |
| Puppet | `.pp` |
| Pyret | `.arr` |
| QML | `.qbs` `.qml` |
| Q# | `.qs` |
| Ragel | `.rl` |
| Rebol | `.r2` `.r3` `.reb` `.rebol` |
| Red | `.red` |
| Redscript | `.reds` |
| Open Policy Agent (Rego) | `.rego` |
| Ren'Py | `.rpy` |
| REXX | `.pprx` `.rex` `.rexx` |
| Roc | `.roc` |
| RPGLE | `.rpgle` `.sqlrpgle` |
| SageMath | `.sage` |
| Scilab | `.sce` `.sci` |
| Seed7 | `.s7i` `.sd7` |
| ShaderLab | `.shader` |
| Sieve | `.sieve` |
| Slang | `.slang` |
| Smali | `.smali` |
| Smalltalk | `.st` |
| SMT-LIB | `.smt2` |
| SourcePawn | `.sp` |
| SQF | `.hqf` `.sqf` |
| Squirrel | `.nut` |
| Stan | `.stan` |
| Starlark | `.bazel` `.bzl` `.bzlmod` `.star` `BUCK` `BUILD` `BUILD.bazel` `MODULE.bazel` `Tiltfile` `WORKSPACE` `WORKSPACE.bazel` `WORKSPACE.bzlmod` |
| SuperCollider | `.scd` |
| Sway | `.sw` |
| SWIG | `.swg` `.swig` |
| LLVM TableGen | `.td` |
| Tact | `.tact` |
| C Shell / Tcsh | `.csh` `.tcsh` |
| TLA+ | `.tla` |
| TypeSpec | `.tsp` |
| Uiua | `.ua` |
| Unison | `.u` |
| UnrealScript | `.uc` `.uci` `.upkg` |
| Ur/Web | `.ur` `.urs` |
| VBScript | `.vbs` |
| VCL | `.vcl` |
| Vyper | `.vy` |
| WebAssembly text | `.wast` `.wat` |
| WebIDL | `.webidl` |
| WESL | `.wesl` |
| WGSL | `.wgsl` |
| Whiley | `.whiley` |
| Wolfram Language | `.mathematica` `.wl` `.wls` |
| Wren | `.wren` |
| XQuery | `.xq` `.xql` `.xqm` `.xquery` `.xqy` |
| Xtend | `.xtend` |
| Yacc / Bison | `.bison` `.y` `.yacc` |
| YARA | `.yar` `.yara` |
| Yul | `.yul` |
| Zeek | `.bro` `.zeek` |
| ZenScript | `.zs` |
| Zephir | `.zep` |
| ZoKrates | `.zok` |
