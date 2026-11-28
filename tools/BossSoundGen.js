#!/usr/bin/env node
'use strict';
/*
 * The Star Eater's voice and sound effects (raids 1.2.1: BossVoice plays vortex:boss.star_eater.<id>) from the owner's
 * recordings: each clip is cut out of its source, made mono (positional) 44.1 kHz, trimmed of leading / trailing silence
 * (laughs, sighs and growls inside a line stay), given a few ms of fade, levelled with two-pass loudnorm (voice -16 LUFS,
 * the bone hits -20 LUFS, true peak -1.5 dBTP; loudnorm's own limiter takes the peaks of the shouts and laughs) and encoded
 * to OGG Vorbis quality 5 (the voice gets a gentle compressor first); the printed loudness is measured on the encoded file.
 *
 * Sources that hold several takes of one line (supercharge_start, rage) or several separate grunts are cut into variants of
 * one event, so the boss says the line once and the take varies.
 *
 * Writes assets/vortex/sounds/boss/star_eater/<clip>.ogg, merges the events into assets/vortex/sounds.json and their
 * subtitles into assets/vortex/lang/en_us.json (other entries kept), and prints every clip's length. Needs ffmpeg on PATH.
 *
 *     node tools/BossSoundGen.js <folder with the source files> <pack root> [copy folder for the oggs]
 */
const fs = require('fs');
const path = require('path');
const {execFileSync} = require('child_process');

const SRC = 'ElevenLabs_2026-11-28T%_Wither Boss_gen_s50_sim75_v4.mp3';
const VOICE = -16, HURT = -20, PEAK = -1.5;

// event -> subtitle and clips [file, from s, to s (null = end)]; several clips = random variants
const EVENTS = {
   intro: {text: 'Another little light! Come to be swallowed!', clips: [['14_46_33']]},
   stage2: {text: 'Enough!', clips: [['14_50_24']]},
   stage3: {text: 'Enough! Prepare for war!', clips: [['14_54_53']]},
   supercharge_start: {text: 'Feel the wrath of a thousand planets.', clips: [['15_01_22', 0, 3.86], ['15_01_22', 3.86, 7.5], ['15_01_22', 7.5, null]]},
   supercharge_broken: {text: 'Clever little sparks!', clips: [['14_52_44']]},
   blinding_pulse: {text: 'Close your eyes.', clips: [['14_53_06']]},
   goon_call: {text: 'Rise, my children! Let\'s get to work!', clips: [['14_53_32']]},
   eclipse_shield: {text: '(laughs) You will not get through this.', clips: [['15_00_29']]},
   echoes: {text: '(growls) Must kill you.', clips: [['14_57_30']]},
   rage: {text: 'You will regret this!', clips: [['14_58_55', 0, 2.71], ['14_58_55', 2.71, 5.32], ['14_58_55', 5.32, 7.85], ['14_58_55', 7.85, null]]},
   rainbow_form: {text: 'Behold, my true radiance!', clips: [['14_58_05']]},
   enrage_low: {text: 'I will not be extinguished!', clips: [['14_58_30']]},
   taunt_kill: {text: 'Fancy getting killed! (laughs)', clips: [['14_48_48']]},
   death: {text: '(sighs) I will be back.', clips: [['14_56_39']]},
   grunt: {text: null, subtitle: 'Star Eater grunts', clips: [['14_55_23', 0, 1.3], ['14_55_23', 1.3, 2.52], ['14_55_23', 2.52, null]]},
   hurt: {text: null, subtitle: 'Star Eater hurts', target: HURT, raw: true, clips: [['wither_skeleton_bone_#1-1795877452080.mp3'],
      ['wither_skeleton_bone_#1-1795877503525.mp3'], ['wither_skeleton_bone_#2-1795877517404.mp3'], ['wither_skeleton_bone_#3-1795877517405.mp3'],
      ['wither_skeleton_bone_#4-1795877517405.mp3']]},
};

// leading / trailing silence off (peak below -50 dB), a 4 ms fade in and a 30 ms fade out against clicks
const TRIM = 'silenceremove=start_periods=1:start_threshold=-50dB:detection=peak,areverse,'
   + 'silenceremove=start_periods=1:start_threshold=-50dB:detection=peak,afade=t=in:d=0.03,areverse,afade=t=in:d=0.004';
// the voice: a gentle 3:1 compressor from about -20 dBFS (soft knee) so the shouts and laughs do not hold the whole line down
// when it is levelled; the bone hits keep their transients
const COMPRESS = ',acompressor=threshold=0.1:ratio=3:attack=5:release=150:knee=2.8';

function ffErr(args) {
   try {
      execFileSync('ffmpeg', ['-hide_banner', '-nostats', '-y', ...args], {stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 24});
      return '';
   } catch (e) {
      throw new Error(String(e.stderr));
   }
}

/** ffmpeg writes its analysis to stderr: run and return stderr. */
function analyse(args) {
   const r = require('child_process').spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...args], {encoding: 'utf8', maxBuffer: 1 << 24});
   if (r.status !== 0) {
      throw new Error(r.stderr);
   }

   return r.stderr;
}

function duration(file) {
   return parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString());
}

function readJson(file) {
   return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

function main() {
   const srcDir = process.argv[2], pack = path.resolve(process.argv[3] || '.'), copy = process.argv[4];
   const outDir = path.join(pack, 'assets/vortex/sounds/boss/star_eater');
   const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'bosssnd-'));
   fs.mkdirSync(outDir, {recursive: true});
   const sounds = readJson(path.join(pack, 'assets/vortex/sounds.json'));
   const lang = readJson(path.join(pack, 'assets/vortex/lang/en_us.json'));
   const report = [];
   try {
      for (const [id, ev] of Object.entries(EVENTS)) {
         const target = ev.target || VOICE;
         const entries = [];
         ev.clips.forEach(([file, from, to], k) => {
            const name = ev.clips.length > 1 ? id + (k + 1) : id;
            const src = path.join(srcDir, file.endsWith('.mp3') ? file : SRC.replace('%', file));
            const cut = [];
            if (from) {
               cut.push('-ss', String(from));
            }

            if (to) {
               cut.push('-to', String(to));
            }

            // 1: cut, mono, 44.1 kHz, trimmed (32-bit float wav in between)
            const wav = path.join(tmp, name + '.wav');
            ffErr([...cut, '-i', src, '-ac', '1', '-af', 'aresample=44100,' + TRIM + (ev.raw ? '' : COMPRESS), '-c:a', 'pcm_f32le', wav]);
            // 2: loudness and true peak
            const norm = 'loudnorm=I=' + target + ':TP=' + PEAK + ':LRA=11';
            const st = analyse(['-i', wav, '-af', norm + ':print_format=json', '-f', 'null', '-']);
            const js = JSON.parse(st.slice(st.lastIndexOf('{'), st.lastIndexOf('}') + 1));
            // 3: level (second pass with the measured values) and encode
            const ogg = path.join(outDir, name + '.ogg');
            const second = norm + ':measured_I=' + js.input_i + ':measured_TP=' + js.input_tp + ':measured_LRA=' + js.input_lra
               + ':measured_thresh=' + js.input_thresh + ':offset=' + js.target_offset + ':linear=true';
            ffErr(['-i', wav, '-af', second + ',aresample=44100', '-ac', '1', '-ar', '44100', '-c:a', 'libvorbis', '-q:a', '5', '-map_metadata', '-1', ogg]);
            const d = duration(ogg);
            const m = analyse(['-i', ogg, '-af', 'ebur128=peak=true', '-f', 'null', '-']);
            const sum = m.slice(m.lastIndexOf('Summary'));
            const li = parseFloat(/I:\s+(-?[0-9.]+) LUFS/.exec(sum)[1]);
            const tp = parseFloat(/Peak:\s+(-?[0-9.]+) dBFS/.exec(sum)[1]);
            entries.push({name: 'vortex:boss/star_eater/' + name, stream: d > 6});
            report.push({id, name, seconds: d, lufs: li, tp});
            if (copy) {
               fs.mkdirSync(copy, {recursive: true});
               fs.copyFileSync(ogg, path.join(copy, name + '.ogg'));
            }
         });
         const key = 'boss.star_eater.' + id;
         sounds[key] = {subtitle: 'subtitles.vortex.' + key, sounds: entries};
         lang['subtitles.vortex.' + key] = ev.text ? 'Star Eater: ' + ev.text : ev.subtitle;
      }
   } finally {
      fs.rmSync(tmp, {recursive: true, force: true});
   }

   fs.mkdirSync(path.join(pack, 'assets/vortex/lang'), {recursive: true});
   fs.writeFileSync(path.join(pack, 'assets/vortex/sounds.json'), JSON.stringify(sounds, null, 2) + '\n');
   fs.writeFileSync(path.join(pack, 'assets/vortex/lang/en_us.json'), JSON.stringify(lang, null, 2) + '\n');
   for (const r of report) {
      console.log(('vortex:boss.star_eater.' + r.id).padEnd(44) + r.name.padEnd(22) + r.seconds.toFixed(2).padStart(6) + ' s  '
         + r.lufs.toFixed(1) + ' LUFS  peak ' + r.tp.toFixed(1) + ' dBTP');
   }
}

main();
