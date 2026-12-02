'use strict';

// Hardware summary from WMI (works on any vendor) plus live GPU telemetry where a
// vendor tool is installed. Today that is nvidia-smi only; other GPUs report
// telemetry as unavailable instead of guessing.

const path = require('node:path');
const { run, powershellJson, findExecutable } = require('./exec');

const PCI_VENDORS = {
  '10DE': 'NVIDIA',
  '1002': 'AMD',
  '1022': 'AMD',
  '8086': 'Intel',
  '1414': 'Microsoft',
  '5143': 'Qualcomm',
  '1AE0': 'Google',
  '15AD': 'VMware',
  '80EE': 'VirtualBox',
};

function vendorFromPnp(pnpId, fallback) {
  const m = /VEN_([0-9A-F]{4})/i.exec(pnpId || '');
  if (m && PCI_VENDORS[m[1].toUpperCase()]) return PCI_VENDORS[m[1].toUpperCase()];
  return fallback || 'Unknown';
}

const WMI_SCRIPT = `
$cpu = @(Get-CimInstance Win32_Processor | Select-Object Name,Manufacturer,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed)
$gpu = @(Get-CimInstance Win32_VideoController | Select-Object Name,AdapterCompatibility,DriverVersion,DriverDate,PNPDeviceID,AdapterRAM,CurrentHorizontalResolution,CurrentVerticalResolution,CurrentRefreshRate)
$vram = @(Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue |
  Select-Object MatchingDeviceId,@{n='Bytes';e={$_.'HardwareInformation.qwMemorySize'}})
$cs = Get-CimInstance Win32_ComputerSystem | Select-Object TotalPhysicalMemory
$mem = @(Get-CimInstance Win32_PhysicalMemory | Select-Object Capacity,Speed,ConfiguredClockSpeed)
$os = Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber
@{cpu=$cpu;gpu=$gpu;vram=$vram;system=$cs;memory=$mem;os=$os} | ConvertTo-Json -Depth 4 -Compress`;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Convert raw WMI JSON into the shape the UI shows. Pure; tested. */
function summarize(raw) {
  const cpus = (raw.cpu || []).map((c) => ({
    model: (c.Name || '').trim() || null,
    vendor: c.Manufacturer || null,
    cores: num(c.NumberOfCores),
    threads: num(c.NumberOfLogicalProcessors),
    maxMHz: num(c.MaxClockSpeed),
  }));

  const vram = raw.vram || [];
  const gpus = (raw.gpu || []).map((g) => {
    const vendor = vendorFromPnp(g.PNPDeviceID, g.AdapterCompatibility);
    const pnp = (g.PNPDeviceID || '').toLowerCase();
    const reg = vram.find((v) => v.MatchingDeviceId && pnp.startsWith(String(v.MatchingDeviceId).toLowerCase()));
    const regBytes = reg && typeof reg.Bytes === 'number' ? reg.Bytes : null;
    return {
      model: g.Name || null,
      vendor,
      driverVersion: g.DriverVersion || null,
      vramBytes: regBytes || num(g.AdapterRAM),
      resolution: g.CurrentHorizontalResolution ? `${g.CurrentHorizontalResolution}x${g.CurrentVerticalResolution}` : null,
      refreshHz: num(g.CurrentRefreshRate),
      active: Boolean(g.CurrentHorizontalResolution),
    };
  });

  const modules = raw.memory || [];
  const speeds = modules.map((m) => num(m.ConfiguredClockSpeed) || num(m.Speed)).filter(Boolean);
  const memory = {
    totalBytes: num(raw.system?.TotalPhysicalMemory),
    modules: modules.length || null,
    speedMTs: speeds.length ? Math.min(...speeds) : null,
  };

  const os = raw.os ? { name: raw.os.Caption || null, build: raw.os.BuildNumber || null } : null;
  return { cpus, gpus, memory, os };
}

function nvidiaSmiPath() {
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  return findExecutable('nvidia-smi.exe', [
    path.join(sysRoot, 'System32', 'nvidia-smi.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'NVIDIA Corporation', 'NVSMI', 'nvidia-smi.exe'),
  ]);
}

const SMI_FIELDS = ['index', 'name', 'driver_version', 'memory.total', 'memory.used', 'temperature.gpu', 'utilization.gpu', 'power.draw', 'clocks.gr'];

/** Parse `nvidia-smi --format=csv,noheader,nounits` output. Pure; tested. */
function parseNvidiaSmi(text) {
  const val = (s) => {
    const t = (s || '').trim();
    if (!t || /N\/A|Not Supported/i.test(t)) return null;
    const n = Number(t);
    return Number.isFinite(n) ? n : t;
  };
  return text.split(/\r?\n/).filter((l) => l.trim()).map((line) => {
    const c = line.split(',').map(val);
    return {
      index: c[0], name: c[1], driverVersion: c[2] == null ? null : String(c[2]),
      memTotalMiB: c[3], memUsedMiB: c[4], tempC: c[5], utilPct: c[6], powerW: c[7], clockMHz: c[8],
    };
  });
}

async function nvidiaTelemetry() {
  const exe = nvidiaSmiPath();
  if (!exe) return null;
  const res = await run(exe, [`--query-gpu=${SMI_FIELDS.join(',')}`, '--format=csv,noheader,nounits'], { timeout: 5000 });
  if (res.code !== 0) return null;
  return parseNvidiaSmi(res.stdout);
}

async function detectHardware() {
  const raw = await powershellJson(WMI_SCRIPT);
  const summary = summarize(raw || {});
  const smi = summary.gpus.some((g) => g.vendor === 'NVIDIA') ? await nvidiaTelemetry() : null;
  if (smi) {
    for (const g of summary.gpus.filter((x) => x.vendor === 'NVIDIA')) {
      const match = smi.find((s) => s.name === g.model) || (smi.length === 1 ? smi[0] : null);
      if (match) g.nvidiaDriver = match.driverVersion;
    }
  }
  return { ...summary, telemetrySource: smi ? 'nvidia-smi' : null };
}

module.exports = { detectHardware, nvidiaTelemetry, summarize, parseNvidiaSmi, vendorFromPnp };
