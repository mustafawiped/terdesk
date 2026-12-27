// Claude Code'u sunucuya hazırlayan adımlar; yalnızca eksik olanlar.
import type { CodeState } from "../../lib/code";
import type { Step } from "../../lib/project";
import * as sh from "../../lib/shell";
import { t } from "../../i18n";

const SCRIPT = "https://claude.ai/install.sh";

export function setupSteps(s: CodeState, home: string): Step[] {
  const state = sh.codeHome(home);
  const out: Step[] = [];
  const packages = [...(s.tmux ? [] : ["tmux"]), ...(s.program || s.curl ? [] : ["curl", "ca-certificates"])];
  if (packages.length) {
    const list = packages.join(" ");
    out.push({
      id: "packages", title: t("Install Ubuntu packages"), lines: [`apt-get install ${list}`], foreign: [], sudo: true, timeout: 1800,
      // Kayıt, yöneticinin dosyası olarak kişinin klasöründe kalmasın diye çıktı doğrudan döner.
      command: `${sh.waitForApt("")}; { set +x; } 2>/dev/null; apt-get -q update && DEBIAN_FRONTEND=noninteractive apt-get -q -o DPkg::Lock::Timeout=600 install -y ${list}`,
    });
  }
  if (!s.program)
    out.push({
      id: "claude", title: t("Download Claude Code to your home folder with Anthropic's installer"), lines: [`curl -fsSL ${SCRIPT} -o install.sh`, "bash install.sh"], foreign: [], sudo: false, timeout: 1800,
      // Önce dosyaya: yarım inen betik çalışmaya başlamasın.
      command: sh.projectSetup(state, home, [`f=$(mktemp)`, `curl -fsSL ${SCRIPT} -o "$f"`, `bash "$f" </dev/null`, `rm -f -- "$f"`]),
    });
  if (s.conf !== sh.CODE_CONF)
    out.push({
      id: "conf", title: t("Write the settings that keep sessions alive"), lines: [`cat > ${state}/tmux.conf`], foreign: [], sudo: false, timeout: 60,
      command: sh.writeRecord(`${state}/tmux.conf`, new TextEncoder().encode(sh.CODE_CONF).length), stdin: sh.CODE_CONF,
    });
  return out;
}
