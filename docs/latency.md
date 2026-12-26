# Latency and feedback

**Version:** 0.1.0-draft
**Status:** normative. Read with [host-plugin-contract.md](host-plugin-contract.md), whose
sections 4 and 7 this extends.

Requirement keywords (MUST, MUST NOT, SHOULD, MAY) are used in the
[RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) sense.

Two plugins fed from one source and mixed back together must arrive aligned. If one of them
delays its output by 512 frames and the other does not, the mix is wrong by 512 frames and
nothing reports it: it sounds like a phase problem, or like nothing at all until something
cancels.

## 1. Declaring latency

A plugin declares how far its output lags its input in one of two ways, chosen by what the
delay is made of:

- `jig:latencyFrames`, a whole number of frames, for a delay that is a count of frames at every
  sample rate: an FFT of 1024 frames is 1024 frames at 44.1 kHz and at 96 kHz.
- `jig:latencySeconds`, a decimal number of seconds, for a delay that is a length of time: a
  2 ms lookahead is 96 frames at 48 kHz and 88 at 44.1 kHz, and no one frame count is right at
  both. A host MUST take it as `round(seconds × sampleRate)` frames at the rate it runs at, and
  the plugin MUST delay by exactly that many, computing its own buffer the same way.

A plugin MUST NOT declare both: they agree at one sample rate at most, so one of them would be
wrong at every other. A plugin that declares neither is assumed to have no latency. The
declaration is what is known before the plugin is loaded (a catalogue, a planner, a host
sizing its delay lines); once it is running, the figure in its `ready` message (section 2) is
the one the host compensates by.

A plugin MUST declare latency that matches the delay it actually introduces. A declared
value that is wrong is worse than no declaration, because the host compensates for it and
the error is applied rather than merely present.

Latency is a property of the signal path, not of the algorithm's cost. A plugin that takes a
long time to compute a block has no latency. A plugin that buffers 1024 frames before
emitting anything has 1024 frames of latency however fast it runs.

## 2. Reporting a change

Latency is not always constant. A plugin with a lookahead limiter, a linear-phase filter or
a variable-size FFT changes its latency when those settings change.

A processor MUST report its current latency in its `ready` message, and MUST send a
`latency` message whenever it changes.

| `type` | Payload | Direction |
|---|---|---|
| `latency` | `{ latencyFrames, fromFrame }` | processor to host |

`fromFrame` is the absolute stream position from which the new value applies. The host
cannot act on a latency change instantaneously, so the plugin says when it takes effect and
the host schedules its compensation against that frame rather than against the moment the
message happened to arrive.

A plugin SHOULD NOT change its latency during playback if it can avoid it. Recompensating a
running graph means changing delay lines while audio flows through them, and no way of doing
that is free of artefacts. A plugin that can pad to its worst case SHOULD do so and declare
that instead.

## 3. How the host compensates

For each node, the host computes the greatest accumulated latency along any path from a
source to that node. Where a node has several inputs whose accumulated latencies differ, the
host inserts delay on the shorter ones so that all inputs arrive aligned with the longest.

The host MUST apply this to every node with more than one input path, and MUST report the
resulting total latency of the graph so that a recording can be aligned against it.

Compensation is delay added to the fast paths. It cannot remove delay from the slow one.
A graph containing a plugin with 4096 frames of latency has at least 4096 frames of latency,
and a host that claims otherwise is wrong.

## Between tracks

Compensation in section 3 aligns the paths inside one graph, joined by connections. Tracks are
not joined by connections: each track's output goes to its own fader and then to the master. So
a track holding a plugin that declares 2047 frames of latency arrives at the master 2047 frames
later than a track with none, unless the host does something about it.

A host SHOULD delay each track that has less latency than the slowest arriving at the same place by
the difference, at the track's output, so parallel tracks arrive together, and SHOULD let the person turn this off. A
track's latency is the longest latency along its chain, counting what section 3 found ahead of
each plugin. A place is the master or a bus, a track made the target of other tracks' outputs. The tracks feeding a bus are
lined up with one another at it, and what comes out of the bus is as late as its own chain plus the slowest of
them, which is what the tracks going straight to the master are lined up with: a bus adds its latency to the
tracks through it and the others wait for it. A send is a parallel copy of a track and is not aligned. The delay is applied at the end of the track, after its fader, so what a take
recorder hears from a track is the track as it was made. The host MUST say how much each track
was delayed, and what the setting is.

Jiggy does this by default. `alignTracks` in `web/host.json` is the starting value, the
checkbox on the Mixer tab changes it and is remembered in the person's browser, and each
track's header says its own latency and how much it was delayed to line up. The largest
delay it can give is `maxTrackDelayMs` in the same file; a difference beyond that is reported
in the console, on the page's log, and that track is left as it was. `OpDispatcher.trackLatencies()` reports both
figures.

The setting belongs to the session as well as the person: a session saved with `jig:alignTracks`
([project-format.md](project-format.md)) is played the way it was saved, so two people hear it alike, and a session
that says nothing is played by the person's own preference.

### Through a composite plugin

A composite plugin ([nested-plugins.md](nested-plugins.md)) declares no latency of its own, and a host MUST NOT take one from its profile.
It is derived. The compiler is given the graph with each composite replaced by its members, so the rule in section 3 acts on every member:
a dry path outside a composite and a wet path through it are aligned by what is actually on each, exactly as if the members had been wired
by hand. The composite's own figure, for track alignment and for a recording, is the greatest accumulated latency from any boundary input to
any boundary output, and a feedback loop through its boundary is found after expansion and refused by the same rule as any other.

## 4. Feedback

A path that returns to its own source has no accumulated latency, because the computation
does not terminate. So section 3 cannot be applied to a cycle, and the question is what
happens instead.

**A cycle MUST contain at least one explicit delay of at least one render quantum.** A host
MUST refuse a graph with a cycle that does not, and MUST report which connections form the
cycle.

This is not a Jig invention and cannot be worked around. The Web Audio API permits a
cycle only if a `DelayNode` lies within it; a cycle without one outputs silence. So a graph
that violates this rule does not fail loudly, it simply stops making sound, which is the
worst available outcome. Refusing it and naming the cycle is strictly better.

A plugin's own latency can make up the quantum, but it is not a `DelayNode`, and the browser cannot
see it. Measured on 2026-12-26 with an AudioWorklet holding 1024 frames in a loop: with no `DelayNode`
Chrome plays the loop and Firefox is silent, the sound that never went round included; with one of 128
frames both play it. So a host using Web Audio that accepts a loop on the strength of a plugin's latency
MUST also put a `DelayNode` of at least one render quantum in it. The loop is that much longer, and
Chrome adds one quantum more of its own, so the time round a loop differs by a quantum between the two.

valis reaches the same rule from the other direction: a feedback path must pass through a
`val:UnitDelay` or the circuit is rejected, and a circuit that will not compile leaves the
previous one playing.

**Latency inside a cycle is not compensated.** The host MUST NOT attempt to compensate any
connection that lies on a cycle, and MUST exclude cycles when computing accumulated latency
for section 3.

The delay in a feedback loop is the thing the user is asking for. It is the delay time, the
comb filter, the resonator. Compensating it away would remove the effect, and there is no
coherent alternative: to align a cycle with itself is to ask for the signal before it
exists.

The consequence, which MUST be documented to the user rather than hidden: a plugin with
declared latency placed inside a feedback loop adds that latency to the loop time. A 1024
frame lookahead limiter in a delay loop makes the delay 1024 frames longer. That is correct
behaviour and it will be reported as a bug.

### 4.1 MIDI loops

The delay rule above is about audio. A MIDI connection carries no delay and no frame count, so
there is nothing to declare that would make a loop of them safe: events would pass round it for
ever, and a plugin that answers each note with another would make a storm. A host MUST refuse
a set of MIDI connections that forms a loop, including a plugin connected to itself, and
SHOULD say which plugins are in it. Jiggy refuses it with the error kind `midi-cycle`.

## 5. Tails

`jig:tailFrames` is how long a plugin keeps producing output after its input falls silent.

It is not latency and MUST NOT be compensated. It matters in exactly one place: an offline
render MUST continue for at least the greatest tail in the graph after the last input event,
or every reverb is cut off at the end of the bounce.

A plugin whose tail is unbounded, such as a freeze or an infinite reverb, MUST declare no
`jig:tailFrames` rather than declaring a very large one. The host then ends an offline
render at the point the user asked for, rather than at a number the plugin invented.

## 6. What a host must not do

- Report a graph's latency as zero because it compensated internally. Compensation aligns
  paths; it does not abolish delay.
- Silently drop a cycle. Section 4.
- Compensate a connection on a cycle. Section 4.
- Treat a `latency` message as applying from the moment it arrived rather than from its
  `fromFrame`.
