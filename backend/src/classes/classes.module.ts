import { AcademicTransitionService } from './academic-transition.service';
import { AcademicTransitionController } from './academic-transition.controller';
import { Module } from '@nestjs/common';
import { ClassesService } from './classes.service';
import { ClassesController } from './classes.controller';
import { UsersModule } from '../users/users.module';
import { ArabicClassesService } from './arabic-classes.service';
import { ArabicClassesController } from './arabic-classes.controller';
import { ClassGroupsService } from './class-groups.service';
import { ArabicClassGroupsService } from './arabic-class-groups.service';

@Module({
  imports: [UsersModule],
  controllers: [ClassesController, AcademicTransitionController, ArabicClassesController],
  providers: [ClassesService, AcademicTransitionService, ArabicClassesService, ClassGroupsService, ArabicClassGroupsService],
  exports: [ClassesService, ArabicClassesService],
})
export class ClassesModule {}
