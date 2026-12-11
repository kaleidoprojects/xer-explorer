"""Build the saved Relate store of the demonstration schedule: data/nnb-pilot.rl

The app runs Relate in memory in the browser. This script saves the same graph
(the NNB pilot demo, with a 1,000-run Monte Carlo written back onto it) as a
single-file Relate store, so it can be opened without the app.

    pip install relate-db==1.2.0
    node cli/xer2neo4j.ts app/public/demo/nnb-pilot.xer --cypher data/nnb-pilot.cypher --simulate 1000
    python scripts/build_store.py data/nnb-pilot.cypher data/nnb-pilot.rl

Then, with the Relate CLI:

    relate query --database data/nnb-pilot.rl --read-only "MATCH (n) RETURN labels(n)[0] AS label, count(*) AS n"
"""
import os
import shutil
import sys

import relate


def main(cypher_path: str, store_path: str) -> None:
    if os.path.isdir(store_path):
        shutil.rmtree(store_path)
    elif os.path.exists(store_path):
        os.remove(store_path)
    conn = relate.connect(database=store_path)
    count = 0
    with open(cypher_path, encoding="utf8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("//"):
                continue
            conn.execute(line.rstrip(";")).fetchall()
            count += 1
    for q in (
        "MATCH (n) RETURN labels(n)[0] AS label, count(*) AS n ORDER BY label",
        "MATCH ()-[r]->() RETURN type(r) AS type, count(*) AS n ORDER BY type",
    ):
        print(conn.execute(q).fetchall())
    conn.close()
    print(f"{count} statements loaded into {store_path}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
