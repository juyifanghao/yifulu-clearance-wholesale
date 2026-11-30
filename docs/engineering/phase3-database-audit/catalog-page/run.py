"""From repo root after python tools/verify.py: python <this script> MYSQL_BIN CONNECTOR_J NEW_OUTPUT."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

here = Path(__file__).resolve().parent
root = Path.cwd()
mysql, driver, output = map(Path, sys.argv[1:])
source = 'market-case/src/main/java/com/yifulu/market/cases/CatalogQueryService.java'
baseline = 'fe5058d4ff692cd088a3454bac2ae4ee85d04d74'
with tempfile.TemporaryDirectory(prefix='catalog-classes-') as tmp:
    classes = Path(tmp)
    old = classes / 'BaselineCatalogQueryService.java'
    raw = subprocess.check_output(['git', 'show', baseline + ':' + source])
    old.write_bytes(raw.replace(b'CatalogQueryService', b'BaselineCatalogQueryService'))
    probe = classes / 'WindowProbe.java'
    probe.write_bytes((here / 'WindowProbe.java.in').read_bytes())
    cp = os.pathsep.join(map(str, (classes, root / '.build', driver.resolve(strict=True))))
    subprocess.run(['javac', '-encoding', 'UTF-8', '-cp', cp, '-d', classes, old, probe], check=True)
    subprocess.run([sys.executable, here.parent / 'measure.py', '--mysql-bin', mysql, '--sizes', '10000',
                    '--samples', '1', '--probe-classpath', cp, '--output', output], check=True)
