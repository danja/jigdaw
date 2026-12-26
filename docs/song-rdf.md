# Song RDF for agents

Identify the root type before editing Turtle. Prefixes can vary.

* **Jiggy** uses `jig:Project` in `session.ttl`. It holds the editable arrangement, transport, mixer and processing graph. See [Project format](project-format.md) and the [worked session](../examples/session-project.ttl).
* **Valis** uses `val:Song` (`http://purl.org/stuff/valis/Song`) in `song.ttl`. It describes tempo, sections, parts, circuits, returns, mix and an optional score. See Valis `docs/songs.md`. Use `read_song` to check the file, `score_song` for a declarative score and `render_song` for WAV stems. Keep the original song and circuits. Import aligned stems on separate Jiggy tracks at the same beat, matching tempo and avoiding a second application of mix settings.

## Minimal Jiggy session

This one-note example tests placement. Add and route an instrument for playback.

```turtle
@base <https://session.invalid/demo/> .
@prefix jig: <http://purl.org/stuff/jigdaw/> .
@prefix trn: <http://purl.org/stuff/transmissions/> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .

<> a jig:Project ; rdfs:label "Demo" ; jig:revision 0 ;
    jig:transport <#transport> ; jig:track <#track-1> .
<#transport> a jig:Transport ; jig:beatsPerBar 4 ; jig:beatUnit 4 ;
    jig:tempoPoint <#tempo-1> .
<#tempo-1> a jig:TempoPoint ; jig:atBeat 0.0 ; jig:bpm 120.0 .
<#track-1> a jig:Track ; rdfs:label "Keys" ; jig:clip <#clip-1> .
<#clip-1> a jig:MidiClip ; trn:startBeat 4.0 ; trn:lengthBeats 4.0 ;
    jig:note <#note-1> .
<#note-1> a jig:Note ; trn:startBeat 1.0 ; trn:lengthBeats 1.0 ;
    trn:pitch 60 ; trn:velocity 96 .
```

Clip starts are absolute beats. Note starts are relative to the clip, so this note begins at beat 5. Preserve stable IRIs and links. Triple order does not determine timing or signal flow.

For audio use `jig:AudioClip` with the same timing fields and `jig:source <media/kick.wav>`. The optional `jig:offsetSeconds` is measured in seconds. In a session ZIP keep media paths relative to the session, preserve credit sidecars and retain any editor and script graphs separately.

For live edits inspect the current project first. Use [MCP](webmcp.md) `graph_apply_changes` with the current `expectedRevision` and `dryRun: true`, then apply without dry run. On conflict read again. Save and reopen a copy to check timing and media.
