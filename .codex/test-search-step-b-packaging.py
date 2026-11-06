"""Offline regression tests for deployment-only packaging; no SSH or DB."""
import ast, hashlib, json, shutil, tempfile, unittest
from pathlib import Path

SOURCE=Path(__file__).with_name('search-step-b-release.py')
TREE=ast.parse(SOURCE.read_text())
FUNCTIONS=[n for n in TREE.body if isinstance(n,ast.FunctionDef) and n.name in ('candidate_ignore','prepare_candidate','sha')]

class PackagingTests(unittest.TestCase):
    def test_source_storage_kept_and_only_runtime_storage_excluded(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)/'production';stage=Path(tmp)/'stage';root.mkdir();stage.mkdir()
            ns={'Path':Path,'shutil':shutil,'hashlib':hashlib,'PROJECT':root,'STAGE':stage}
            exec(compile(ast.Module(body=FUNCTIONS,type_ignores=[]),str(SOURCE),'exec'),ns)
            fixture={
                'backend/src/modules/video-generation/storage/local-video.storage.js':'production-video',
                'backend/src/modules/video-generation/tests/fixtures/data/example.json':'fixture',
                'backend/storage/private':'do-not-copy','backend/data/private':'do-not-copy',
                'backend/uploads/private':'do-not-copy','backend/.env':'do-not-copy',
                'frontend/src/support/SupportCenter.tsx':'production-support',
                'docs/example.md':'docs','scripts/container-start.sh':'entrypoint',
                'deploy/example.yml':'deploy','Dockerfile':'docker','.dockerignore':'ignore',
                'package.json':'{}','package-lock.json':'{}'}
            for name,text in fixture.items():
                p=root/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_text(text)
            payload=stage/'payload/backend/src/modules/ai/search/query-planner.js'
            payload.parent.mkdir(parents=True);payload.write_text('PRIVATE_PERSON')
            protected={name:ns['sha'](root/name) for name in fixture if '/src/' in name}
            candidate=ns['prepare_candidate']({'files':[{'path':str(payload.relative_to(stage/'payload')).replace('\\','/')}]},protected)
            for name in protected:self.assertEqual(ns['sha'](candidate/name),protected[name])
            for name in ['backend/storage','backend/data','backend/uploads','backend/.env']:self.assertFalse((candidate/name).exists())
            self.assertEqual((candidate/'backend/src/modules/ai/search/query-planner.js').read_text(),'PRIVATE_PERSON')

if __name__=='__main__':unittest.main()
